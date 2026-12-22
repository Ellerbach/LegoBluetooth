    function error(e) { $("error").textContent = e.message || String(e); }
    function renderState(text) {
      if (text.startsWith("delta|")) { render(mergeDelta(text)); return; }
      if (!text.startsWith("unchanged|")) { render(text); return; }
      if (!remoteRevision || text.trim() !== `unchanged|${remoteRevision}`) throw new Error("Invalid state revision.");
    }
    async function request(path, body, hub = session) {
      const options = body === undefined ? {} : {method:"POST", headers:{"X-Lego-Remote":"1","Content-Type":"text/plain"}, body};
      if (path === "/state" && remoteRevision) {
        options.headers = {"X-Lego-State":remoteRevision};
        if (remoteRows) {
          options.headers["X-Lego-Layout"] = remoteLayout;
          options.headers["X-Lego-Version"] = remoteVersion;
          options.headers["X-Lego-Sequence"] = remoteSequence;
          options.headers["X-Lego-Gaps"] = "1";
        }
      }
      if (body !== undefined && hub !== null) options.headers["X-Lego-Hub"] = String(hub);
      const timeoutMs = path === "/state" ? 10000 : path === "/motor" || path === "/step" ? 1500 : path === "/sound" || path === "/sound/setup" ? 15000 : 0;
      const controller = timeoutMs ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      if (controller) options.signal = controller.signal;
      try {
        const response = await fetch(path, options);
        const text = await response.text();
        if (!response.ok) throw new Error(text);
        return text;
      } catch (e) {
        if (path === "/state" && controller.signal.aborted) throw new Error("Remote state request timed out.");
        if ((path === "/motor" || path === "/step") && controller.signal.aborted) throw new Error("Motor request timed out after 1.5 seconds.");
        if ((path === "/sound" || path === "/sound/setup") && controller.signal.aborted) throw new Error("DUPLO sound request timed out.");
        throw e;
      } finally { if (timeout !== null) clearTimeout(timeout); }
    }
    function motorState(port) {
      const key = `${session}:${port}`;
      if (!motors.has(key)) motors.set(key, {hub:session, port, speed:0, generation:0, pending:0, moving:false, display:null});
      return motors.get(key);
    }
    function showSpeed(state) {
      if (state.display) state.display.textContent = ` Requested power: ${state.speed}% `;
      if (state.slider) state.slider.value = String(state.speed);
    }
    function motor(state, power, path, refresh = false) {
      if (refresh && state.pending) return;
      const generation = state.generation;
      state.pending++;
      motorQueue = motorQueue.then(async () => {
        if (generation !== state.generation) return;
        try { await request(path, `${state.port},${power}`, state.hub); }
        catch (e) {
          error(e);
          if (power !== 0 && generation === state.generation) stopMotor(state);
        }
      }).then(() => { state.pending--; });
    }
    function stopMotor(state, send = true, force = false) {
      const wasMoving = state.moving || state.pending > 0;
      state.generation++;
      state.speed = 0;
      state.moving = false;
      showSpeed(state);
      if (send && (wasMoving || force)) motor(state, 0, "/motor");
      return wasMoving;
    }
    function stopAll(send = true, reason = "") {
      let stopped = false;
      for (const state of motors.values()) if (stopMotor(state, send)) stopped = true;
      if (stopped && reason) error(new Error(reason));
    }
    function stopHub(hub, send = true, reason = "") {
      let stopped = false;
      for (const state of motors.values()) if (state.hub === hub && stopMotor(state, send)) stopped = true;
      if (stopped && reason) error(new Error(reason));
    }
    function setMotorPower(state, power, replacePending = false) {
      if (!connected || state.hub !== session) return;
      if (power !== 0 && replacePending) state.generation++;
      state.speed = power;
      showSpeed(state);
      if (power === 0) stopMotor(state);
      else { state.moving = true; motor(state, power, "/motor"); }
    }
    function changeMotor(state, direction) {
      if (!connected || state.hub !== session) return;
      if ($("motorMode").value === "step") {
        state.moving = true;
        motor(state, direction * 50, "/step");
      } else {
        const power = $("motorMode").value === "full" ? direction * 100 :
          Math.max(-100, Math.min(100, state.speed + direction * 10));
        setMotorPower(state, power);
      }
    }
    setInterval(() => {
      for (const state of motors.values())
        if (state.speed !== 0) motor(state, state.speed, "/motor", true);
    }, 600);
    window.addEventListener("blur", () => stopAll(true, "Motor stop requested: the remote page lost focus."));
    document.addEventListener("visibilitychange", () => { if (document.hidden) stopAll(true, "Motor stop requested: the remote page was hidden."); });
    $("motorMode").onchange = () => stopHub(session);
