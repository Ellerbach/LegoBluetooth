    let renderedHub=null,scanning=false;
    const portKeys = new Map();
    function render(text) {
      const rows = text.trim().split("\n").map(row => row.split("|"));
      const current = rows.find(row => row[0] === "connected");
      if (!current) throw new Error("Invalid remote state.");
      resetServerEpoch(rows);
      connected = current[1] === "1";
      $("status").textContent=connected?`Connected: ${current[2]||"LEGO hub"}`:"Not connected";
      renderHub(rows);
      planQueries(rows, current);
      const connections = rows.filter(row => row[0] === "connection");
      for (const row of connections) if (row[4] !== "1") stopHub(row[1], false, `Motor control stopped: hub ${row[1]} disconnected.`);
      if (!connected && current[3]) stopHub(current[3], false, `Motor control stopped: hub ${current[3]} disconnected.`);
      if(session!==renderedHub){lastSequence=null;$("notifications").replaceChildren();}
      $("connections").replaceChildren(...connections.map(row => {
        const option = document.createElement("option");
        option.value = row[1];
        option.textContent = `${row[2] || "LEGO hub"} (${row[3]})${row[4] === "1" ? "" : " - disconnected"}`;
        return option;
      }));
      if (current[3]) $("connections").value = current[3];
      $("connections").disabled = !connections.length;
      const hubs = rows.filter(row => row[0] === "hub");
      const selected = $("hubs").value;
      $("hubs").replaceChildren(...hubs.map(row => {
        const option = document.createElement("option");
        option.value = row[3]; option.textContent = `${row[2] || "LEGO hub"} (${row[3]})`; return option;
      }));
      if (hubs.some(row => row[3] === selected)) $("hubs").value = selected;
      $("connect").disabled = !hubs.length || scanning;
      $("disconnect").disabled = !connections.some(row => row[1] === current[3]);
      $("send").disabled = !connected;
      const ports = rows.filter(row => row[0] === "port");
      const style = configureTrainControls(text, current, ports);
      const key = JSON.stringify([ports, style]);
      const motorKey = JSON.stringify([ports.filter(row => row[3] === "1"), style]);
      if (key !== portKey || session !== renderedHub) {
        if (connected && portKeys.has(session) && portKeys.get(session) !== motorKey)
          stopHub(session, true, "Motor stop requested: motor attachments or control style changed.");
        if (connected) portKeys.set(session, motorKey);
        portKey = key;
        renderedHub = session;
        $("ports").replaceChildren();
        readingElements.clear();
        if (!ports.length) $("ports").textContent = "No devices reported.";
        for (const row of ports) {
          const port = Number(row[1]), type = Number(row[2]), div = document.createElement("div");
          div.className = "motor";
          div.append(document.createTextNode(`Port ${port}: ${types[type] || "Device"} (0x${type.toString(16).padStart(4, "0")}) `));
          if (row[3] === "1") {
            const state = motorState(port);
            state.slider = null;
            if (useTrainControls(style, type)) {
              renderTrainMotor(port, state, div);
            } else {
              for (const [label, direction] of [["Reverse / -", -1], ["Forward / +", 1]]) {
                const button = document.createElement("button");
                button.textContent = label; button.className = "drive";
                button.onclick = () => changeMotor(state, direction); div.append(button);
              }
              const stop = document.createElement("button");
              stop.textContent = "Stop"; stop.onclick = () => stopMotor(state, true, true); div.append(stop);
              state.display = document.createElement("span"); showSpeed(state); div.append(state.display);
            }
          }
          if (style !== "standard" && type === 42) renderTrainSounds(port, row[4], div);
          if ([20,21,23,43].includes(type)) {
            const reading = document.createElement("span");
            readingElements.set(port, reading); div.append(reading);
          }
          if (type === 23) {
            const controls = document.createElement("div"), select = document.createElement("select"), button = document.createElement("button"), hub = session;
            select.setAttribute("aria-label", `Color to send to LED on port ${port}`);
            const placeholder = document.createElement("option");
            placeholder.value = ""; placeholder.textContent = "Select color"; placeholder.disabled = true;
            select.append(placeholder);
            colors.forEach((color, index) => {
              const option = document.createElement("option");
              option.value = String(index); option.textContent = color; select.append(option);
            });
            select.value = "";
            button.textContent = "Set color"; button.disabled = true;
            select.onchange = () => { button.disabled = select.value === ""; };
            button.onclick = async () => {
              const color = Number(select.value);
              if (select.value === "" || !Number.isInteger(color) || color < 0 || color >= colors.length) {
                error(new Error("Select an LED color."));
                return;
              }
              button.disabled = true; select.disabled = true;
              try {
                await sendRaw(`08 00 81 ${port.toString(16).padStart(2, "0")} 11 51 00 ${color.toString(16).padStart(2, "0")}`, hub);
              } finally { select.disabled = false; button.disabled = select.value === ""; }
            };
            controls.append(select, button); div.append(controls);
          }
          $("ports").append(div);
        }
      }
      for (const row of ports) {
        const port = Number(row[1]), type = Number(row[2]), element = readingElements.get(port);
        if (element) element.textContent = readingText(rows.find(r => r[0] === "reading" && Number(r[1]) === port), type);
      }
      renderNotifications(rows);
      rememberRevision(rows);
    }
    let statePending=false,stateError=null,stateRevision=0;
    async function update(){
      if (statePending || actionPending || [...motors.values()].some(m => m.pending)) return;
      statePending = true;
      const revision=stateRevision;
      try {
        const text = await request("/state");
        if (revision === stateRevision) {
          renderState(text);
          if (stateError && $("error").textContent === stateError) $("error").textContent = "";
          stateError = null;
        }
      } catch (e) { remoteRevision = null; error(e); stateError = $("error").textContent; }
      finally { statePending = false; }
    }
    async function action(path,body,hub=session) {
      const revision = ++stateRevision;
      actionPending++;
      $("error").textContent = "";
      try {
        const text = await request(path, body, hub);
        if (revision === stateRevision) render(text);
      } catch (e) { error(e); }
      finally { actionPending--; }
    }
    async function sendRaw(body,hub=session) {
      try { await request("/raw", body, hub); $("error").textContent = ""; }
      catch (e) { error(e); }
    }
    $("scan").onclick=async()=>{stopAll();scanning=true;$("scan").disabled=true;$("connect").disabled=true;await motorQueue;await action("/scan","");scanning=false;$("scan").disabled=false;$("connect").disabled=!$("hubs").children.length;};
    $("connect").onclick=async()=>{if(scanning)return;stopAll();await motorQueue;await action("/connect",$("hubs").value);};
    $("disconnect").onclick = async () => {
      const hub = $("connections").value;
      stopHub(hub); await motorQueue; await action("/disconnect", "", hub);
    };
    $("connections").onchange = () => action("/select", $("connections").value);
    $("stopAll").onclick=()=>stopAll();
    $("send").onclick=()=>sendRaw($("raw").value.trim().replace(/\s+/g," "));
    update(); setInterval(update, 2000);
