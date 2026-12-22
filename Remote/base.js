    const $ = id => document.getElementById(id);
    let connected = false, portKey = "", motorQueue = Promise.resolve(), lastSequence = null, actionPending = 0, remoteRevision = null;
    let remoteLayout = null, remoteVersion = null, remoteSequence = null, remoteRows = null, browserEpoch = null;
    function resetServerEpoch(rows) {
      const layout = rows.find(row => row[0] === "layout");
      if (!layout) return;
      const epoch = layout[1].slice(0, layout[1].lastIndexOf("-"));
      if (browserEpoch !== epoch) {
        browserEpoch = epoch; lastSequence = null; $("notifications").replaceChildren();
        if (typeof resetQueryEpoch === "function") resetQueryEpoch(epoch);
      }
    }
    const validCount = value => /^\d+$/.test(value || "") && Number.isSafeInteger(Number(value));
    function rememberRevision(rows) {
      const get = name => rows.find(row => row[0] === name);
      const revision = get("revision"), layout = get("layout"), version = get("version"), sequence = get("notifications");
      remoteRevision = revision && revision[1] || null;
      if (remoteRevision && layout && layout[1] && version && sequence &&
          validCount(version[1]) && validCount(sequence[1]) &&
          remoteRevision === `${layout[1].slice(0, layout[1].lastIndexOf("-"))}-${version[1]}`) {
        remoteLayout = layout[1]; remoteVersion = version[1]; remoteSequence = sequence[1];
        remoteRows = rows.filter(row => row[0] !== "message" && row[0] !== "missed").map(row => row.slice());
      } else {
        remoteLayout = remoteVersion = remoteSequence = remoteRows = null;
      }
    }
    function mergeDelta(text) {
      const rows = text.trim().split("\n").map(row => row.split("|")), header = rows.shift();
      if (!remoteRows || header.length !== 4 || header[1] !== remoteLayout ||
          header[2] !== remoteVersion || header[3] !== remoteSequence) throw new Error("Invalid state delta base.");
      const next = remoteRows.map(row => row.slice()), messages = [], seen = new Set();
      let revision = null, version = null, sequence = null, missed = null;
      for (const row of rows) {
        if (row[0] === "message") { messages.push(row); continue; }
        if (row[0] === "missed") {
          if (missed !== null || row.length !== 2 || !validCount(row[1])) throw new Error("Invalid state delta gap.");
          missed = row[1]; continue;
        }
        if (!["revision","version","notifications","property","reading"].includes(row[0]))
          throw new Error("Invalid state delta row.");
        const key = row[0] + (row[0] === "property" || row[0] === "reading" ? ":" + row[1] : "");
        if (seen.has(key)) throw new Error("Duplicate state delta row.");
        seen.add(key);
        if (["revision","version","notifications"].includes(row[0]) && row.length !== 2)
          throw new Error("Invalid state delta marker.");
        const index = next.findIndex(old => old[0] === row[0] &&
          (row[0] !== "property" && row[0] !== "reading" || old[1] === row[1]));
        if (row[0] === "reading" && (index < 0 || row.length !== 10)) throw new Error("Unknown state reading.");
        if (row[0] === "property" && (row.length !== 3 || !validCount(row[1]))) throw new Error("Invalid state property.");
        if (index < 0) next.push(row); else next[index] = row;
        if (row[0] === "revision") revision = row[1];
        if (row[0] === "version") version = row[1];
        if (row[0] === "notifications") sequence = row[1];
      }
      const epoch = remoteLayout.slice(0, remoteLayout.lastIndexOf("-"));
      const start = missed === null ? Number(remoteSequence) + 1 : Number(missed);
      if (!validCount(version) || !validCount(sequence) || Number(version) < Number(remoteVersion) ||
          revision !== `${epoch}-${version}` || Number(sequence) < Number(remoteSequence) ||
          (missed !== null && (start <= Number(remoteSequence) + 1 || start > Number(sequence) + 1)) ||
          messages.length !== Number(sequence) - start + 1 ||
          messages.some((row, i) => row.length !== 3 || row[1] !== String(start + i)))
        throw new Error("Invalid state delta sequence.");
      return next.concat(missed === null ? [] : [["missed", missed]], messages).map(row => row.join("|")).join("\n") + "\n";
    }
    const motors = new Map();
    const types = {1:"Motor",2:"Train motor",5:"Button",8:"Light",20:"Battery voltage",21:"Battery current",22:"Sound",23:"Hub LED",34:"External tilt sensor",35:"Motion sensor",37:"Color and distance sensor",38:"External motor",39:"Internal motor",40:"Internal tilt sensor",41:"Duplo motor",42:"Duplo speaker",43:"Duplo color sensor",44:"Duplo speedometer",46:"Technic motor",47:"Technic XL motor",48:"Medium angular motor",49:"Large angular motor",54:"Gesture sensor",55:"Remote buttons",57:"Accelerometer",58:"Gyro sensor",59:"Tilt sensor",60:"Temperature sensor",61:"Color sensor",62:"Distance sensor",63:"Force sensor",64:"Color light matrix"};
    const hubTypes = {0:"WeDo 2.0",32:"DUPLO train",33:"DUPLO train",64:"BOOST Move Hub",65:"Powered Up Hub",66:"Powered Up remote control",67:"Mario",68:"Luigi",69:"Peach",96:"SMART Brick",128:"Technic Control+ Hub",129:"Technic Large Hub",131:"SPIKE Essential Hub",132:"Technic Move Hub"};
    const colors = ["Black", "Pink", "Purple", "Blue", "Light blue", "Cyan", "Green", "Yellow", "Orange", "Red", "White"];
    const properties = {1:"Advertising name",2:"Button",3:"Firmware version",4:"Hardware version",5:"RSSI",6:"Battery level",7:"Battery type",8:"Manufacturer",9:"Radio firmware",10:"Protocol version",11:"System type",12:"Network ID",13:"Primary MAC",14:"Secondary MAC",15:"Network family",24:"Battery voltage",25:"Battery current"};
    const messageTypes = {1:"Hub property",2:"Hub action",3:"Hub alert",4:"Attached I/O",5:"Hub error",8:"Network command",16:"Boot mode",17:"Firmware lock",18:"Firmware lock request",19:"Firmware lock status",33:"Port information request",34:"Port mode information request",65:"Input format setup",66:"Combined input setup",67:"Port information",68:"Port mode information",69:"Port value",70:"Combined port value",71:"Input format",72:"Combined input format",97:"Virtual port setup",129:"Port output command",130:"Port output feedback"};
    const hex = n => "0x" + n.toString(16).padStart(2, "0").toUpperCase();
    const bytesText = bytes => bytes.map(b => hex(b)).join(" ") || "(none)";
    function packet(raw, type) {
      if (!/^[\da-f]{2}(?:-[\da-f]{2})*$/i.test(raw || "")) return null;
      const b = raw.split("-").map(x => parseInt(x, 16));
      let pos = 1, length = b[0];
      if (length & 0x80) {
        if (b.length < 4) return null;
        length = (length & 0x7f) | (b[1] << 7); pos = 2;
      }
      return length === b.length && b.length >= pos + 2 && b[pos + 1] === type ? b.slice(pos + 2) : null;
    }
    function property(rows, id) {
      const row = rows.find(row => row[0] === "property" && Number(row[1]) === id);
      const p = row && packet(row[2], 1);
      return p && p[0] === id && p[1] === 6 ? p.slice(2) : null;
    }
    function version(value) {
      if (!value || value.length !== 4) return "Not reported";
      const digits = value.slice().reverse().map(v => v.toString(16).padStart(2, "0")).join("");
      return /^[0-9]{8}$/.test(digits) ? `${digits[0]}.${digits[1]}.${digits.slice(2,4)}.${digits.slice(4)}` : "Unknown";
    }
