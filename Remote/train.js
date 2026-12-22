    let styleSession = null, trainState = "";
    const styles = new Map();
    $("controlStyle").value = "auto";
    function configureTrainControls(text, current, ports) {
      trainState = text;
      const next = connected ? current[3] || "connected" : null;
      if (next !== styleSession) {
        styleSession = next; $("controlStyle").value = styles.get(next) || "auto";
      }
      const style = $("controlStyle").value;
      $("modeOptions").hidden = style === "train";
      $("trainHelp").hidden = style === "standard" || (style === "auto" && !ports.some(row => isTrainMotor(Number(row[2]))));
      return style;
    }
    function isTrainMotor(type) { return type === 2 || type === 41; }
    function useTrainControls(style, type) { return style === "train" || (style === "auto" && isTrainMotor(type)); }
    $("controlStyle").onchange = () => {
      styles.set(styleSession, $("controlStyle").value);
      if (trainState) render(trainState);
    };
    function renderTrainMotor(port, state, div) {
      for (const [label, power] of [["Full reverse", -100], ["Stop", 0], ["Full forward", 100]]) {
        const button = document.createElement("button");
        button.textContent = label; button.className = "drive";
        button.onclick = () => power === 0 ? stopMotor(state, true, true) : setMotorPower(state, power, true);
        div.append(button);
      }
      const slider = document.createElement("input");
      slider.type = "range"; slider.min = "-100"; slider.max = "100"; slider.step = "10";
      slider.setAttribute("aria-label", `Requested train power for port ${port}`);
      slider.onchange = () => {
        const power = Number(slider.value);
        if (!Number.isInteger(power) || power < -100 || power > 100) {
          error(new Error("Invalid train power."));
          showSpeed(state);
          return;
        }
        setMotorPower(state, power, true);
      };
      state.slider = slider;
      state.display = document.createElement("span");
      showSpeed(state); div.append(slider, state.display);
    }
    function renderTrainSounds(port, revision, div) {
      const controls = document.createElement("div"), buttons = [], hub = session;
      for (const [label, sound] of [["Horn", 9], ["Brake", 3], ["Departure", 5], ["Water refill", 7], ["Steam", 10]]) {
        const button = document.createElement("button");
        button.textContent = label;
        button.onclick = async () => {
          for (const item of buttons) item.disabled = true;
          try {
            const status = await request("/sound/setup", `${port},${revision}`, hub);
            if (status === "wait") await new Promise(resolve => setTimeout(resolve, 1000));
            else if (status !== "ready") throw new Error("Unexpected speaker setup response.");
            await request("/sound", `${port},${revision},${sound}`, hub);
            $("error").textContent = "";
          }
          catch (e) { error(e); }
          finally { for (const item of buttons) item.disabled = false; }
        };
        buttons.push(button); controls.append(button);
      }
      div.append(controls);
    }
