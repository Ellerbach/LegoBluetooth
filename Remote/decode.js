    function addNotification(text) {
      const item = document.createElement("li");
      item.textContent = text;
      $("notifications").append(item);
      while ($("notifications").children.length > 50) $("notifications").removeChild($("notifications").children[0]);
    }
    function renderNotifications(rows) {
      const marker = rows.find(row => row[0] === "notifications");
      if (!marker) return;
      const latest = Number(marker[1]);
      if (!Number.isSafeInteger(latest)) return;
      if (lastSequence !== null && latest < lastSequence) {
        if (connected) return;
        lastSequence = null;
      }
      const messages = rows.filter(row => row[0] === "message");
      const missed = rows.some(row => row[0] === "missed") && (lastSequence === null || latest > lastSequence);
      if (missed) addNotification("Some notifications were missed.");
      for (const row of messages) {
        const sequence = Number(row[1]);
        if (Number.isSafeInteger(sequence) && (lastSequence === null || sequence > lastSequence)) {
          if (!missed && lastSequence !== null && sequence > lastSequence + 1) addNotification("Some notifications were missed.");
          let decoded = decodeNotification(row[2] || "");
          const value = packet(row[2], 69);
          const reading = value && rows.find(r => r[0] === "reading" && Number(r[1]) === value[0] && Number(r[9]) === sequence);
          const port = reading && rows.find(r => r[0] === "port" && Number(r[1]) === value[0]);
          if (port) {
            const text = readingText(reading, Number(port[2]));
            if (/^(?:Reported color:|Detected color:)/.test(text) || /^-?\d+(?:\.\d+)? (?:V|mA)$/.test(text))
              decoded = decoded.replace(/value bytes: .* \(format depends on mode\)$/, `value: ${text}`);
          }
          addNotification(`${decoded} [${row[2] || "empty"}]`);
          lastSequence = sequence;
        }
      }
      if (lastSequence === null || latest > lastSequence) lastSequence = latest;
    }
    function decodeNotification(raw) {
      if (!/^[\da-f]{2}(?:-[\da-f]{2})*$/i.test(raw)) return "Malformed notification";
      const bytes = raw.split("-").map(x => parseInt(x, 16));
      let pos = 1, length = bytes[0];
      if (length & 0x80) {
        if (bytes.length < 4) return "Malformed extended header";
        length = (length & 0x7f) | (bytes[1] << 7); pos = 2;
      }
      if (length !== bytes.length || bytes.length < pos + 2) return "Malformed notification length";
      const hub = bytes[pos], type = bytes[pos + 1], p = bytes.slice(pos + 2);
      let detail = messageTypes[type] || `Unknown message ${hex(type)}`;
      if (type === 1 && p.length >= 2) {
        const ops = {1:"set",2:"enable updates",3:"disable updates",4:"reset",5:"request",6:"update"};
        detail = `${properties[p[0]] || "Property " + hex(p[0])}: ${ops[p[1]] || "operation " + hex(p[1])}`;
        const value = p.slice(2);
        if (value.length) {
          if (p[1] === 6 && [1,8,9].includes(p[0])) detail += `: ${new TextDecoder().decode(Uint8Array.from(value)).replace(/\0+$/, "")}`;
          else if (p[1] === 6 && p[0] === 2 && value.length === 1) detail += value[0] === 0 ? ": released" : value[0] === 1 ? ": pressed" : `: ${hex(value[0])}`;
          else if (p[1] === 6 && p[0] === 5 && value.length === 1) detail += `: ${value[0] > 127 ? value[0] - 256 : value[0]} dBm`;
          else if (p[1] === 6 && p[0] === 6 && value.length === 1) detail += `: ${value[0]}%`;
          else if (p[1] === 6 && p[0] === 7 && value.length === 1) detail += `: ${{0:"standard",1:"rechargeable"}[value[0]] || "unknown"}`;
          else if (p[1] === 6 && p[0] === 11 && value.length === 1) detail += `: ${hubTypes[value[0]] || "unknown (" + hex(value[0]) + ")"}`;
          else if (p[1] === 6 && (p[0] === 3 || p[0] === 4)) detail += `: ${version(value)}`;
          else if (p[1] === 6 && p[0] === 24 && value.length === 2) detail += `: ${(value[0] + value[1] * 256) / 1000} V`;
          else detail += `: ${bytesText(value)}`;
        }
      } else if (type === 2 && p.length >= 1) {
        const actions = {48:"will switch off",49:"will disconnect",50:"will enter boot mode"};
        detail = `Hub action: ${actions[p[0]] || hex(p[0])}`;
      } else if (type === 3 && p.length >= 2) {
        const alerts = {1:"Low voltage",2:"High current",3:"Low signal",4:"Overpower"};
        detail = `${alerts[p[0]] || "Alert " + hex(p[0])}: operation ${hex(p[1])}`;
        if (p[1] === 4 && p.length >= 3) detail += p[2] === 0 ? ", OK" : `, active (${hex(p[2])})`;
      } else if (type === 4 && p.length >= 2) {
        if (p[1] === 0) detail = `Port ${p[0]}: detached`;
        else if ((p[1] === 1 || p[1] === 2) && p.length >= (p[1] === 1 ? 12 : 6)) {
          const io = p[2] | (p[3] << 8);
          detail = `Port ${p[0]}: ${p[1] === 2 ? "virtual " : ""}${types[io] || "device " + hex(io)} attached`;
          if (p[1] === 2) detail += ` (ports ${p[4]} and ${p[5]})`;
        } else detail = `Port ${p[0]}: invalid or unknown attachment event`;
      } else if (type === 5 && p.length >= 2) {
        const errors = {1:"acknowledged",2:"message acknowledged",3:"buffer overflow",4:"timeout",5:"command not recognized",6:"invalid use",7:"overcurrent",8:"internal error"};
        detail = `Hub error for ${messageTypes[p[0]] || hex(p[0])}: ${errors[p[1]] || hex(p[1])}`;
      } else if ((type === 69 || type === 70) && p.length >= 1) {
        detail = `Port ${p[0]} ${type === 70 ? "combined " : ""}value bytes: ${bytesText(p.slice(1))} (format depends on mode)`;
      } else if (type === 67 && p.length >= 2) {
        detail = `Port ${p[0]} information ${hex(p[1])}: ${bytesText(p.slice(2))}`;
      } else if (type === 68 && p.length >= 3) {
        const info = {0:"name",1:"raw range",2:"percent range",3:"SI range",4:"symbol",5:"mapping",7:"motor bias",8:"capabilities",128:"value format"};
        const value = p.slice(3);
        detail = `Port ${p[0]} mode ${p[1]} ${info[p[2]] || "information " + hex(p[2])}: `;
        if ((p[2] === 0 || p[2] === 4) && value.length)
          detail += new TextDecoder().decode(Uint8Array.from(value)).replace(/\0+$/, "");
        else if (p[2] === 128 && value.length >= 4) {
          const formats = ["8-bit integer", "16-bit integer", "32-bit integer", "32-bit float"];
          detail += `${value[0]} dataset(s), ${formats[value[1]] || "type " + hex(value[1])}, ${value[2]} figures, ${value[3]} decimals`;
        } else detail += bytesText(value);
      } else if (type === 71 && p.length >= 7) {
        const delta = (p[2] + p[3] * 256 + p[4] * 65536 + p[5] * 16777216);
        detail = `Port ${p[0]} input mode ${p[1]}, delta ${delta}, notifications ${p[6] ? "enabled" : "disabled"}`;
      } else if (type === 130 && p.length >= 2 && p.length % 2 === 0) {
        const flags = [[1,"in progress"],[2,"completed"],[4,"discarded"],[8,"idle"],[16,"busy/full"]];
        const entries = [];
        for (let i = 0; i < p.length; i += 2) {
          const names = flags.filter(flag => p[i + 1] & flag[0]).map(flag => flag[1]);
          entries.push(`port ${p[i]}: ${names.length ? names.join(", ") : "no known flags"} (${hex(p[i + 1])})`);
        }
        detail = "Output feedback: " + entries.join("; ");
      } else if (p.length) detail += `: ${bytesText(p)}`;
      return `Hub ${hub}: ${detail}`;
    }
