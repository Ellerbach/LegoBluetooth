    function renderHub(rows) {
      if (!connected) { $("hubDetails").textContent = "Connect a hub to see its details."; return; }
      const system = property(rows, 11), battery = property(rows, 6), batteryType = property(rows, 7);
      const voltage = property(rows, 24), signal = property(rows, 5);
      const type = system && system.length === 1 ? hubTypes[system[0]] || `Unknown (${hex(system[0])})` : "Not reported";
      const percent = battery && battery.length === 1 && battery[0] <= 100 ? `${battery[0]}%` : "Not reported";
      const kind = batteryType && batteryType.length === 1 ? ({0:"standard",1:"rechargeable"}[batteryType[0]] || "unknown type") : "";
      const volts = voltage && voltage.length === 2 ? ` · Voltage at request: ${(voltage[0] + voltage[1] * 256) / 1000} V` : "";
      const rssi = signal && signal.length === 1 ? ` · Signal: ${signal[0] > 127 ? signal[0] - 256 : signal[0]} dBm` : "";
      $("hubDetails").textContent = `Type: ${type} · Battery: ${percent}${kind ? " (" + kind + ")" : ""}${volts}${rssi} · Firmware: ${version(property(rows, 3))} · Hardware: ${version(property(rows, 4))}`;
    }
    function readingText(row, type) {
      if (!row) return "Waiting for hub details";
      const info = packet(row[2], 67), input = packet(row[7], 71), value = packet(row[8], 69);
      if (info && info.length >= 8 && info[1] === 1 && !(info[4] & 1))
        return type === 23 ? "Color not reported (output only)" : "Mode 0 is not readable";
      if (!input || input.length !== 7 || input[1] !== 0 || !value || value.length < 2)
        return type === 23 ? "Color not reported by hub" : "Waiting for reading";
      const format = packet(row[6], 68);
      if (!format || format.length !== 7 || format[1] !== 0 || format[2] !== 128 || format[3] !== 1)
        return "Reading format unavailable";
      const data = value.slice(1);
      if ((type === 23 || type === 43) && format[4] === 0 && data.length === 1) {
        const color = data[0] === 255 ? "None" : colors[data[0]] || `Unknown (${hex(data[0])})`;
        return type === 23 ? `Reported color: ${color}` : `Detected color: ${color}`;
      }
      const raw = packet(row[3], 68), si = packet(row[4], 68), symbol = packet(row[5], 68);
      if (!raw || !si || !symbol || raw.length !== 11 || si.length !== 11 ||
          raw[1] !== 0 || raw[2] !== 1 || si[1] !== 0 || si[2] !== 3 || symbol[1] !== 0 || symbol[2] !== 4)
        return "Reading metadata unavailable";
      const unit = new TextDecoder().decode(Uint8Array.from(symbol.slice(3))).replace(/\0.*$/, "");
      if ((type === 20 && unit !== "mV" && unit !== "V") || (type === 21 && unit !== "mA" && unit !== "A"))
        return "Unknown reading unit";
      const rawView = new DataView(Uint8Array.from(raw.slice(3)).buffer);
      const siView = new DataView(Uint8Array.from(si.slice(3)).buffer);
      const dataView = new DataView(Uint8Array.from(data).buffer);
      let n;
      if (format[4] === 0 && data.length === 1) n = dataView.getInt8(0);
      else if (format[4] === 1 && data.length === 2) n = dataView.getInt16(0, true);
      else if (format[4] === 2 && data.length === 4) n = dataView.getInt32(0, true);
      else if (format[4] === 3 && data.length === 4) n = dataView.getFloat32(0, true);
      else return "Unsupported reading format";
      const a = rawView.getFloat32(0, true), b = rawView.getFloat32(4, true);
      const c = siView.getFloat32(0, true), d = siView.getFloat32(4, true);
      const scaled = c + (n - a) * (d - c) / (b - a);
      if (![n, a, b, c, d, scaled].every(Number.isFinite) || a === b) return "Invalid reading metadata";
      if (type === 20) return `${(unit === "mV" ? scaled / 1000 : scaled).toFixed(2)} V`;
      return `${(unit === "A" ? scaled * 1000 : scaled).toFixed(0)} mA`;
    }
