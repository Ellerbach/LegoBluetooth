// Licensed to Laurent Ellerbach under one or more agreements.
// Laurent Ellerbach licenses this file to you under the MIT license.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { TextDecoder } = require("node:util");

class Element {
  constructor() {
    this.children = [];
    this.events = {};
    this.attributes = {};
    this.value = "";
    this.textContent = "";
  }
  addEventListener(name, handler) { this.events[name] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) {
    this.children = items;
    if (items.length && !this.value) this.value = items[0].value;
  }
  removeChild(item) { this.children.splice(this.children.indexOf(item), 1); }
}

const elements = {};
const document = {
  hidden: false,
  events: {},
  getElementById(id) { return elements[id] ||= new Element(); },
  createElement() { return new Element(); },
  createTextNode(text) { return { textContent: text }; },
  addEventListener(name, handler) { this.events[name] = handler; },
};
const window = { events:{}, addEventListener(name, handler) { this.events[name] = handler; } };
const calls = [];
const routedCalls = [];
const selectionStates = {};
let disconnectedState;
const intervals = [];
const timeouts = [];
let finishDrive;
let deferDrive = true;
let deferCommand = "";
let failDrive = false;
let failRaw = false;
let deferRaw = false;
let finishRaw;
let failSound = false;
let failSoundSetup = false;
let soundSetupStatus = "wait";
let deferSound = false;
let finishSound;
let queryBusy = false;
let deferQuery = false;
let finishQuery;
let failQuery;
let deferState = false;
let stateRequests = 0;
let stateHeader;
let stateHeaders;
let stateOverride = null;
let finishState;
let failState;
let deferScan = false;
let finishScan;
let state = [
  "connected|1|Test",
  "hub|0|Test|AB",
  "port|1|39|1",
  "port|2|20|0",
  "port|3|38|1",
  "notifications|6",
  "message|1|0F-00-04-00-01-27-00-00-00-00-10-00-00-00-10",
  "message|2|06-00-01-06-06-64",
  "message|3|07-00-82-01-09-02-02",
  "message|4|06-00-45-3C-65-0B",
  "message|5|04-00-99-7F",
  "message|6|05-00-82-00",
].join("\n") + "\n";

function fetch(url, options) {
  if (url === "/state") {
    stateRequests++;
    stateHeaders = options.headers;
    stateHeader = options.headers && options.headers["X-Lego-State"];
    if (deferState) return new Promise((resolve, reject) => {
      finishState = () => resolve({ ok:true, text:async () => state });
      failState = reject;
      if (options.signal) options.signal.addEventListener("abort", () => reject(new Error("Request aborted")));
    });
    return Promise.resolve({ ok:true, text:async () => stateOverride === null ? state : stateOverride });
  }
  calls.push([url, options.body]);
  routedCalls.push([url, options.body, options.headers["X-Lego-Hub"]]);
  if (deferScan && url === "/scan")
    return new Promise(resolve => { finishScan = () => resolve({ ok:true, text:async () => state }); });
  if (url === "/select" && selectionStates[options.body])
    return Promise.resolve({ ok:true, text:async () => selectionStates[options.body] });
  if (url === "/disconnect" && disconnectedState)
    return Promise.resolve({ ok:true, text:async () => disconnectedState });
  if (url === "/sound/setup") {
    if (failSoundSetup) {
      failSoundSetup = false;
      return Promise.resolve({ ok:false, text:async () => "Speaker setup failed" });
    }
    return Promise.resolve({ ok:true, text:async () => soundSetupStatus });
  }
  if (failSound && url === "/sound") {
    failSound = false;
    return Promise.resolve({ ok:false, text:async () => "Speaker write failed" });
  }
  if (deferSound && url === "/sound") {
    deferSound = false;
    return new Promise((resolve, reject) => {
      finishSound = () => resolve({ ok:true, text:async () => "OK" });
      if (options.signal) options.signal.addEventListener("abort", () => reject(new Error("Request aborted")));
    });
  }
  if (failRaw && url === "/raw") {
    failRaw = false;
    return Promise.resolve({ ok:false, text:async () => "LED write failed" });
  }
  if (deferRaw && url === "/raw") {
    deferRaw = false;
    return new Promise(resolve => { finishRaw = () => resolve({ ok:true, text:async () => "OK" }); });
  }
  if (queryBusy && url === "/query") return Promise.resolve({ ok:false, status:409, text:async () => "busy" });
  if (deferQuery && url === "/query") return new Promise((resolve,reject)=>{
    finishQuery=()=>resolve({ok:true,status:200,text:async()=> "OK"});
    failQuery=reject;
    if(options.signal) options.signal.addEventListener("abort",()=>reject(new Error("Request aborted")));
  });
  if (deferCommand && url === "/motor" && options.body === deferCommand) {
    deferCommand = "";
    return new Promise((resolve, reject) => {
      finishDrive = () => resolve({ ok:true, text:async () => "OK" });
      if (options.signal) options.signal.addEventListener("abort", () => reject(new Error("Request aborted")));
    });
  }
  if (failDrive && url === "/motor" && options.body === "1,10") {
    failDrive = false;
    return Promise.resolve({ ok:false, text:async () => "BLE write failed" });
  }
  if (deferDrive && url === "/motor" && options.body === "1,10") {
    deferDrive = false;
    return new Promise(resolve => { finishDrive = () => resolve({ ok:true, text:async () => "OK" }); });
  }
  return Promise.resolve({ ok:true, text:async () => "OK" });
}

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
assert.match(html, /<option value="full">/, "The full-power mode must be selectable.");
const scripts = [...html.matchAll(/<script src="\/([^"]+)"><\/script>/g)].map(match => match[1]);
assert.ok(scripts.length > 1, "The page must load the split scripts.");
const stylesheet = html.match(/<link rel="stylesheet" href="\/([^"]+)">/);
assert.ok(stylesheet, "The page must load its stylesheet.");
const resources = ["index.html", stylesheet[1], ...scripts];
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "deploy.json"), "utf8"));
const project = fs.readFileSync(path.join(__dirname, "Remote.nfproj"), "utf8");
const server = fs.readFileSync(path.join(__dirname, "Program.cs"), "utf8");
const webFiles = server.match(/WebFiles\s*=\s*\{([^}]+)\}/);
assert.ok(webFiles, "The server must declare its web resources.");
assert.equal(manifest.Files.length, resources.length);
for (const name of resources) {
  assert.ok(fs.statSync(path.join(__dirname, name)).size <= 8192, `${name} exceeds 8 KiB`);
  assert.ok(manifest.Files.some(file => file.SourceFilePath === `Remote\\${name}` && file.DestinationFilePath === `I:\\${name}`), `${name} missing from manifest`);
  assert.ok(project.includes(`<Content Include="${name}">`), `${name} missing from project content`);
  assert.ok(webFiles[1].includes(`"${name}"`), `${name} missing from server allowlist`);
}
const context = vm.createContext({
  document, window, fetch, TextDecoder, Uint8Array, AbortController,
  setInterval(fn, delay) { const timer = { fn, delay }; intervals.push(timer); return timer; },
  setTimeout(fn, delay) { const timer = { fn, delay, cleared:false }; timeouts.push(timer); return timer; },
  clearTimeout(timer) { timer.cleared = true; },
});
for (const script of scripts) vm.runInContext(fs.readFileSync(path.join(__dirname, script), "utf8"), context, {filename:script});
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let i = 0; i < 6; i++) await tick(); };
const heartbeat = () => intervals.find(timer => timer.delay === 600).fn();

(async () => {
  await flush();
  assert.equal(elements.status.textContent, "Connected: Test");
  assert.equal(elements.hubs.children[0].value, "AB", "discovered hubs keep address identity");
  assert.equal(elements.ports.children.length, 3);
  assert.equal(elements.ports.children[1].children.length, 2);
  const notifications = () => elements.notifications.children.map(item => item.textContent);
  assert.match(notifications()[0], /Port 0: Internal motor attached/);
  assert.match(notifications()[1], /Battery level: update: 100%/);
  assert.match(notifications()[2], /port 1: in progress, idle .*port 2: completed/);
  assert.match(notifications()[3], /Port 60 value bytes: 0x65 0x0B \(format depends on mode\)/);
  assert.match(notifications()[4], /Unknown message 0x99/);
  assert.match(notifications()[5], /Malformed notification length/);
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  assert.equal(notifications().length, 6);
  state = state.replace("notifications|6", "notifications|25") + "message|25|05-00-05-81-07\n";
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  assert.match(notifications()[6], /Some notifications were missed/);
  assert.match(notifications()[7], /Hub error for Port output command: overcurrent/);
  assert.match(vm.runInContext('decodeNotification("0A-00-44-00-01-80-01-02-04-00")', context),
    /Port 0 mode 1 value format: 1 dataset\(s\), 32-bit integer/);

  const telemetry = [
    "connected|1|Test|1",
    "property|11|06-00-01-0B-06-41",
    "property|6|06-00-01-06-06-4B",
    "property|7|06-00-01-07-06-01",
    "property|3|09-00-01-03-06-34-12-01-10",
    "property|24|07-00-01-18-06-20-1C",
    "port|60|20|0|1",
    "reading|60|0B-00-43-3C-01-02-02-03-00-00-00|0E-00-44-3C-00-01-00-00-00-00-00-50-73-45|0E-00-44-3C-00-03-00-00-00-00-00-00-16-46|0A-00-44-3C-00-04-6D-56-00-00|0A-00-44-3C-00-80-01-01-04-00|0A-00-47-3C-00-32-00-00-00-01|06-00-45-3C-65-0B|26",
    "port|50|23|0|2",
    "reading|50|0B-00-43-32-01-04-02-00-00-03-00||||||",
    "port|18|43|0|3",
    "reading|18|0B-00-43-12-01-06-05-1F-00-00-00||||0A-00-44-12-00-80-01-00-03-00|0A-00-47-12-00-01-00-00-00-01|05-00-45-12-09",
    "notifications|26",
    "message|26|06-00-45-3C-65-0B",
  ].join("\n");
  vm.runInContext("render(" + JSON.stringify(telemetry) + ")", context);
  assert.match(elements.hubDetails.textContent, /Powered Up Hub.*75% \(rechargeable\).*7\.2 V.*1\.0\.01\.1234/);
  assert.match(elements.ports.children[0].children[1].textContent, /^7\.19 V$/);
  assert.match(notifications().at(-1), /Port 60 value: 7\.19 V/);
  assert.match(elements.ports.children[1].children[1].textContent, /not reported \(output only\)/);
  assert.equal(elements.ports.children[2].children[1].textContent, "Detected color: Red");
  assert.equal(elements.ports.children[2].children.length, 2, "a color sensor must not get LED controls");
  const led = elements.ports.children[1].children[2].children;
  assert.equal(led[0].attributes["aria-label"], "Color to send to LED on port 50");
  assert.equal(led[1].disabled, true);
  assert.ok(led[0].children.some(option => option.value === "9" && option.textContent === "Red"));
  led[0].value = "9"; led[0].onchange();
  deferRaw = true;
  const pendingColor = led[1].onclick();
  assert.equal(led[0].disabled, true);
  assert.equal(led[1].disabled, true);
  finishRaw(); await pendingColor;
  assert.equal(led[0].disabled, false);
  assert.deepEqual(calls.at(-1), ["/raw", "08 00 81 32 11 51 00 09"]);
  assert.match(elements.ports.children[1].children[1].textContent, /not reported \(output only\)/);
  failRaw = true;
  await led[1].onclick();
  assert.match(elements.error.textContent, /LED write failed/);
  assert.equal(led[1].disabled, false);
  vm.runInContext("render(" + JSON.stringify(telemetry) + ")", context);
  assert.equal(elements.ports.children[1].children[2].children[0].value, "9");
  calls.length = 0;
  const query = intervals.find(timer => timer.delay === 500).fn;
  queryBusy = true;
  await query();
  assert.deepEqual(calls.at(-1), ["/query", "05 00 01 0b 05"]);
  queryBusy = false;
  await query();
  assert.deepEqual(calls.at(-1), ["/query", "05 00 01 0b 05"]);
  for (let i = 0; i < 30; i++) await query();
  assert.ok(calls.some(call => call[1] === "0a 00 41 3c 00 32 00 00 00 01"));
  assert.ok(!calls.some(call => call[1].startsWith("0a 00 41 32 ")));
  calls.length = 0;
  const malformed = telemetry.replace("00-50-73-45", "00-00-00-00");
  vm.runInContext("render(" + JSON.stringify(malformed) + ")", context);
  assert.match(elements.ports.children[0].children[1].textContent, /Invalid reading metadata/);
  const newHub = "connected|1|Another|2\nport|50|23|0|4\nnotifications|25\n";
  vm.runInContext("render(" + JSON.stringify(newHub) + ")", context);
  assert.match(elements.hubDetails.textContent, /Type: Not reported.*Battery: Not reported/);
  assert.match(elements.ports.children[0].children[1].textContent, /Waiting for hub details/);
  const otherLed = newHub.replace("port|50|23|0|4", "port|17|23|0|5");
  vm.runInContext("render(" + JSON.stringify(otherLed) + ")", context);
  const otherControls = elements.ports.children[0].children[2].children;
  otherControls[0].value = "3"; otherControls[0].onchange();
  await otherControls[1].onclick();
  assert.deepEqual(calls.at(-1), ["/raw", "08 00 81 11 11 51 00 03"]);
  calls.length = 0;
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);

  const motor1 = elements.ports.children[0].children;
  const motor3 = elements.ports.children[2].children;
  elements.motorMode.value = "steady";
  motor1[2].onclick();
  motor1[2].onclick();
  await flush();
  assert.deepEqual(calls, [["/motor", "1,10"]]);
  heartbeat();
  motor1[3].onclick();
  finishDrive();
  await flush();
  assert.deepEqual(calls, [["/motor", "1,10"], ["/motor", "1,0"]]);
  assert.match(motor1[4].textContent, /0%/);

  motor1[2].onclick();
  motor1[2].onclick();
  motor3[1].onclick();
  await flush();
  assert.deepEqual(calls.slice(-3), [["/motor", "1,10"], ["/motor", "1,20"], ["/motor", "3,-10"]]);
  heartbeat();
  await flush();
  assert.deepEqual(calls.slice(-2), [["/motor", "1,20"], ["/motor", "3,-10"]]);

  elements.motorMode.value = "step";
  elements.motorMode.onchange();
  await flush();
  assert.deepEqual(calls.slice(-2), [["/motor", "1,0"], ["/motor", "3,0"]]);
  motor1[2].onclick();
  await flush();
  assert.deepEqual(calls.at(-1), ["/step", "1,50"]);
  const count = calls.length;
  heartbeat();
  await flush();
  assert.equal(calls.length, count);
  window.events.blur();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "1,0"]);
  assert.match(elements.error.textContent, /lost focus/);

  motor1[3].onclick();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "1,0"]);
  elements.motorMode.value = "steady";
  elements.motorMode.onchange();
  failDrive = true;
  motor1[2].onclick();
  await flush();
  assert.deepEqual(calls.slice(-2), [["/motor", "1,10"], ["/motor", "1,0"]]);
  assert.match(elements.error.textContent, /BLE write failed/);
  assert.match(motor1[4].textContent, /0%/);
  deferCommand = "1,10";
  motor1[2].onclick(); await flush();
  const requestsDuringMotor = stateRequests;
  await vm.runInContext("update()", context);
  assert.equal(stateRequests, requestsDuringMotor, "background polling does not compete with a pending motor request");
  const motorTimeout = timeouts.findLast(timer => timer.delay === 1500 && !timer.cleared);
  assert.ok(motorTimeout, "a stalled motor request must have a timeout");
  motorTimeout.fn(); await flush();
  assert.match(elements.error.textContent, /motor request timed out/i);
  assert.match(motor1[4].textContent, /0%/);
  assert.deepEqual(calls.at(-1), ["/motor", "1,0"], "a timed-out motor command still requests a stop");

  const poweredHub = "connected|1|Powered Up|3\nport|5|38|1|11\nport|9|2|1|12\nnotifications|0\n";
  vm.runInContext("render(" + JSON.stringify(poweredHub) + ")", context);
  assert.equal(elements.controlStyle.value, "auto");
  assert.equal(elements.trainHelp.hidden, false);
  assert.equal(elements.ports.children[0].children[1].textContent, "Reverse / -");
  assert.equal(elements.ports.children[1].children[1].textContent, "Full reverse");
  elements.controlStyle.value = "train"; elements.controlStyle.onchange();
  assert.equal(elements.modeOptions.hidden, true);
  let trainMotor = elements.ports.children[0].children;
  assert.equal(trainMotor[1].textContent, "Full reverse");
  assert.equal(trainMotor[2].textContent, "Stop");
  assert.equal(trainMotor[3].textContent, "Full forward");
  assert.equal(trainMotor[4].attributes["aria-label"], "Requested train power for port 5");
  assert.equal(elements.ports.children[1].children[3].textContent, "Full forward");
  trainMotor[3].onclick();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "5,100"]);
  assert.equal(trainMotor[4].value, "100");
  heartbeat(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "5,100"]);
  trainMotor[4].value = "-30"; trainMotor[4].onchange();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "5,-30"]);
  assert.match(trainMotor[5].textContent, /-30%/);
  trainMotor[1].onclick(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "5,-100"]);
  trainMotor[2].onclick(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "5,0"]);
  deferCommand = "5,100";
  trainMotor[3].onclick(); await flush();
  trainMotor[4].value = "60"; trainMotor[4].onchange();
  trainMotor[1].onclick();
  const beforeSuperseded = calls.length;
  finishDrive(); await flush();
  assert.deepEqual(calls.slice(beforeSuperseded), [["/motor", "5,-100"]], "new train power supersedes queued power");
  trainMotor[2].onclick(); await flush();
  elements.ports.children[1].children[3].onclick(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "9,100"]);
  elements.controlStyle.value = "standard"; elements.controlStyle.onchange(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "9,0"], "changing control style stops moving motors");
  assert.equal(elements.modeOptions.hidden, false);
  assert.equal(elements.ports.children[0].children[1].textContent, "Reverse / -");

  const discoveringTrain = "connected|1|Train|4\nport|0|41|1|1\nnotifications|0\n";
  vm.runInContext("render(" + JSON.stringify(discoveringTrain) + ")", context);
  elements.ports.children[0].children[3].onclick(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,100"]);
  state = "connected|1|Train|4\nport|0|41|1|1\nport|7|42|0|2\nnotifications|0\n";
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  await flush();
  assert.match(elements.ports.children[0].children[5].textContent, /100%/, "a newly reported speaker must not stop the motor");
  heartbeat(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,100"], "motor heartbeat continues after an unrelated port change");
  vm.runInContext("render(" + JSON.stringify(discoveringTrain) + ")", context);
  await flush();
  assert.match(elements.ports.children[0].children[5].textContent, /100%/, "an unrelated device removal must not stop the motor");
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  const replacedMotor = state.replace("port|0|41|1|1", "port|0|41|1|3");
  vm.runInContext("render(" + JSON.stringify(replacedMotor) + ")", context);
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,0"], "a changed motor attachment still requests a stop");
  assert.match(elements.error.textContent, /motor attachments or control style changed/);
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  assert.equal(elements.controlStyle.value, "auto", "DUPLO motor selects automatic controls");
  trainMotor = elements.ports.children[0].children;
  const sounds = elements.ports.children[1].children[1].children;
  assert.deepEqual(sounds.map(button => button.textContent), ["Horn", "Brake", "Departure", "Water refill", "Steam"]);
  deferSound = true;
  const pendingSound = sounds[0].onclick();
  assert.ok(sounds.every(button => button.disabled));
  await flush();
  assert.deepEqual(routedCalls.at(-1), ["/sound/setup", "7,2", "4"]);
  const setupDelay = timeouts.findLast(timer => timer.delay === 1000 && !timer.cleared);
  assert.ok(setupDelay, "speaker setup must wait one second without blocking the browser");
  trainMotor[3].onclick(); await flush();
  heartbeat(); await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,100"], "motor heartbeat remains active while waiting for speaker setup");
  trainMotor[2].onclick(); await flush();
  setupDelay.fn(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/sound", "7,2,9", "4"]);
  finishSound(); await pendingSound;
  assert.ok(sounds.every(button => !button.disabled));
  soundSetupStatus = "ready";
  for (const [index, sound] of [[1,3], [2,5], [3,7], [4,10]]) {
    await sounds[index].onclick();
    assert.deepEqual(calls.at(-1), ["/sound", `7,2,${sound}`]);
  }
  failSoundSetup = true;
  await sounds[0].onclick();
  assert.match(elements.error.textContent, /Speaker setup failed/);
  assert.deepEqual(calls.at(-1), ["/sound/setup", "7,2"], "a failed setup must not play a sound");
  failSound = true;
  await sounds[0].onclick();
  assert.match(elements.error.textContent, /Speaker write failed/);
  assert.ok(sounds.every(button => !button.disabled));
  deferSound = true;
  const stalledSound = sounds[0].onclick();
  await flush();
  const soundTimeout = timeouts.findLast(timer => timer.delay === 15000 && !timer.cleared);
  assert.ok(soundTimeout, "a stalled sound request must have a timeout");
  soundTimeout.fn(); await stalledSound;
  assert.match(elements.error.textContent, /sound request timed out/i);
  assert.ok(sounds.every(button => !button.disabled));
  trainMotor[3].onclick(); await flush();
  document.hidden = true; document.events.visibilitychange(); await flush(); document.hidden = false;
  assert.deepEqual(calls.slice(-2), [["/motor", "0,100"], ["/motor", "0,0"]]);
  assert.equal(trainMotor[4].value, "0");
  elements.controlStyle.value = "standard"; elements.controlStyle.onchange();
  vm.runInContext("render(" + JSON.stringify(state) + ")", context);
  assert.equal(elements.controlStyle.value, "standard", "manual style persists across polls");
  assert.equal(elements.ports.children[1].children.length, 1, "sounds are omitted from standard controls");
  const train = elements.ports.children[0].children;
  elements.motorMode.value = "full";
  elements.motorMode.onchange();
  train[2].onclick();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,100"]);
  assert.match(train[4].textContent, /100%/);
  const beforeFullHeartbeat = calls.length;
  heartbeat();
  await flush();
  assert.equal(calls.length, beforeFullHeartbeat + 1);
  assert.deepEqual(calls.at(-1), ["/motor", "0,100"]);
  train[1].onclick();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,-100"]);
  assert.match(train[4].textContent, /-100%/);
  elements.motorMode.value = "steady";
  elements.motorMode.onchange();
  await flush();
  assert.deepEqual(calls.at(-1), ["/motor", "0,0"]);
  elements.motorMode.value = "full";
  train[2].onclick();
  await flush();
  train[3].onclick();
  await flush();
  assert.deepEqual(calls.slice(-2), [["/motor", "0,100"], ["/motor", "0,0"]]);
  train[1].onclick();
  await flush();
  document.hidden = true;
  document.events.visibilitychange();
  await flush();
  document.hidden = false;
  assert.deepEqual(calls.slice(-2), [["/motor", "0,-100"], ["/motor", "0,0"]]);
  assert.match(elements.error.textContent, /page was hidden/);
  const nextTrain = state.replace("Train|4", "Train|5");
  vm.runInContext("render(" + JSON.stringify(nextTrain) + ")", context);
  assert.equal(elements.controlStyle.value, "auto", "a new DUPLO connection resets the default style");
  vm.runInContext("render(" + JSON.stringify(poweredHub.replace("|3\n", "|6\n")) + ")", context);
  assert.equal(elements.controlStyle.value, "auto", "a generic hub defaults to automatic controls");
  elements.controlStyle.value = "train"; elements.controlStyle.onchange();
  assert.equal(elements.ports.children[0].children.length, 6, "generic motors get no DUPLO sound controls");

  const connectionRows = "connection|100|Alpha|AAA|1\nconnection|101|Beta|BBB|1\n";
  const alpha = "connected|1|Alpha|100\n" + connectionRows +
    "port|0|2|1|10\nport|1|38|1|11\nnotifications|0\n";
  const beta = "connected|1|Beta|101\n" + connectionRows +
    "port|0|2|1|12\nnotifications|0\n";
  selectionStates["100"] = alpha;
  selectionStates["101"] = beta;
  vm.runInContext("render(" + JSON.stringify(alpha) + ")", context);
  assert.equal(elements.ports.children[0].children[1].textContent, "Full reverse", "type 0x02 gets train controls");
  assert.equal(elements.ports.children[1].children[1].textContent, "Reverse / -", "other motors retain standard controls");
  elements.ports.children[0].children[3].onclick(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/motor", "0,100", "100"]);
  elements.connections.value = "101";
  await elements.connections.onchange();
  assert.equal(elements.status.textContent, "Connected: Beta");
  heartbeat(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/motor", "0,100", "100"], "the first hub continues receiving heartbeats");
  elements.ports.children[0].children[1].onclick(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/motor", "0,-100", "101"], "same port on another hub is routed separately");
  heartbeat(); await flush();
  assert.deepEqual(routedCalls.slice(-2), [["/motor", "0,100", "100"], ["/motor", "0,-100", "101"]]);
  elements.connections.value = "100"; await elements.connections.onchange();
  assert.match(elements.ports.children[0].children[5].textContent, /100%/, "switching hubs preserves requested power");
  disconnectedState = beta.replace("connection|100|Alpha|AAA|1\n", "");
  await elements.disconnect.onclick(); await flush();
  assert.deepEqual(routedCalls.slice(-2), [["/motor", "0,0", "100"], ["/disconnect", "", "100"]]);
  heartbeat(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/motor", "0,-100", "101"], "disconnecting one hub leaves the other running");
  elements.stopAll.onclick(); await flush();
  assert.deepEqual(routedCalls.at(-1), ["/motor", "0,0", "101"]);
  disconnectedState = null;
  state = alpha; deferState = true;
  const oldPoll = vm.runInContext("update()", context);
  elements.connections.value = "101"; await elements.connections.onchange();
  finishState(); await oldPoll;
  assert.equal(elements.status.textContent, "Connected: Beta", "a stale poll cannot undo a hub selection");
  deferState = false;

  deferState = true;
  const firstPoll = vm.runInContext("update()", context);
  const requestsBeforeOverlap = stateRequests;
  await vm.runInContext("update()", context);
  assert.equal(stateRequests, requestsBeforeOverlap, "state polls must not overlap");
  finishState();
  await firstPoll;
  const failedPoll = vm.runInContext("update()", context);
  failState(new Error("state unavailable"));
  await failedPoll;
  assert.match(elements.error.textContent, /state unavailable/);
  deferState = false;
  await vm.runInContext("update()", context);
  assert.equal(stateRequests, requestsBeforeOverlap + 2, "polling must resume after an error");

  deferState = true;
  const stalledPoll = vm.runInContext("update()", context);
  const stateTimeout = timeouts.findLast(timer => timer.delay === 10000 && !timer.cleared);
  assert.ok(stateTimeout, "a stalled state request must have a timeout");
  stateTimeout.fn();
  await stalledPoll;
  assert.match(elements.error.textContent, /state.*timed out/i);
  deferState = false;
  state = "connected|1|Train|3\nport|0|41|1|1\nnotifications|27\nmessage|27|0F-00-04-00-01-29-00-00-00-00-10-00-00-00-10\n";
  await vm.runInContext("update()", context);
  assert.match(elements.ports.children[0].children[0].textContent, /Duplo motor/);
  assert.match(notifications().at(-1), /Duplo motor attached/);
  assert.equal(elements.error.textContent, "");

  vm.runInContext('queryQueue = [{body:"05 00 01 06 05"}]', context);
  deferScan = true;
  const pendingScan = vm.runInContext('$("scan").onclick()', context);
  await flush();
  assert.equal(elements.connect.disabled, true, "Connect is blocked until the rescan result renders");
  const staleConnect = elements.connect.onclick;
  await staleConnect();
  assert.equal(calls.some(call => call[0] === "/connect"), false, "stale Connect calls are rejected during a scan");
  const requestsDuringScan = stateRequests, callsDuringScan = calls.length;
  await vm.runInContext("update()", context);
  await intervals.find(timer => timer.delay === 500).fn();
  assert.equal(stateRequests, requestsDuringScan, "state polling pauses during a long hub action");
  assert.equal(calls.length, callsDuringScan, "telemetry pauses during a long hub action");
  finishScan(); await pendingScan;
  deferScan = false;
  await vm.runInContext("update()", context);
  await intervals.find(timer => timer.delay === 500).fn();
  assert.equal(stateRequests, requestsDuringScan + 1, "state polling resumes after the action");
  assert.equal(calls.at(-1)[0], "/query", "telemetry resumes after the action");

  deferQuery = true;
  vm.runInContext('queryQueue = [{body:"05 00 01 06 05",retries:0}]', context);
  await intervals.find(timer => timer.delay === 500).fn();
  const queryTimeout = timeouts.findLast(timer => timer.delay === 3000 && !timer.cleared);
  assert.ok(queryTimeout, "automatic queries have a bounded lifetime");
  queryTimeout.fn();
  await flush();
  assert.match(elements.error.textContent, /Automatic query timed out/, "stalled automatic queries release the gate");
  assert.equal(vm.runInContext("queryQueue.length", context), 1, "a stalled query is retried");
  deferQuery = false;

  state = "revision|epoch-one-1\nlayout|epoch-one-1\nconnected|1|Epoch hub|3\nnotifications|1\nmessage|1|05-00-99-7F\n";
  await vm.runInContext("update()", context);
  assert.equal(notifications().length, 1, "the first server epoch initializes notifications");
  state = "revision|epoch-two-1\nlayout|epoch-two-1\nconnected|1|Epoch hub|3\nnotifications|1\nmessage|1|05-00-99-7F\n";
  await vm.runInContext("update()", context);
  assert.equal(notifications().length, 1, "a server epoch change clears and then reinitializes notifications");

  state = "revision|boot-a-1\nconnected|1|Train|3\nport|0|41|1|1\nnotifications|0\n";
  await vm.runInContext("update()", context);
  const displayedPort = elements.ports.children[0];
  stateOverride = "unchanged|boot-a-1\n";
  await vm.runInContext("update()", context);
  assert.equal(stateHeader, "boot-a-1", "the browser sends its last applied snapshot revision");
  assert.equal(elements.ports.children[0], displayedPort, "unchanged polls preserve the rendered controls");
  stateOverride = "unchanged|wrong\n";
  await vm.runInContext("update()", context);
  assert.match(elements.error.textContent, /invalid state revision/i);
  stateOverride = null;
  state = state.replace("boot-a-1", "boot-b-1").replace("Train|3", "New train|4");
  await vm.runInContext("update()", context);
  assert.equal(stateHeader, undefined, "a malformed response forces a full resynchronization");
  assert.equal(elements.status.textContent, "Connected: New train");
  stateOverride = "unchanged|boot-b-1\n";
  await vm.runInContext("update()", context);
  assert.equal(stateHeader, "boot-b-1", "a restarted server supplies a new revision");

  const colorReading = telemetry.split("\n").find(row => row.startsWith("reading|18|")) + "|1";
  const deltaBase = [
    "revision|boot-c-10", "layout|boot-c-4", "version|10", "connected|1|Color hub|8",
    "port|18|43|0|3", colorReading, "notifications|1", "message|1|05-00-45-12-09",
  ].join("\n") + "\n";
  stateOverride = null; state = deltaBase;
  await vm.runInContext("update()", context);
  const colorControl = elements.ports.children[0];
  const delta = [
    "delta|boot-c-4|10|1", "revision|boot-c-12", "version|12",
    "property|6|06-00-01-06-06-4B",
    colorReading.replace("05-00-45-12-09|1", "05-00-45-12-03|3"),
    "notifications|3", "message|2|06-00-01-06-06-4B", "message|3|05-00-45-12-03",
  ].join("\n") + "\n";
  stateOverride = delta;
  await vm.runInContext("update()", context);
  assert.equal(stateHeaders["X-Lego-Layout"], "boot-c-4");
  assert.equal(stateHeaders["X-Lego-Version"], "10");
  assert.equal(stateHeaders["X-Lego-Sequence"], "1");
  assert.equal(stateHeaders["X-Lego-Gaps"], "1");
  assert.equal(elements.ports.children[0], colorControl, "incremental readings preserve controls");
  assert.match(elements.ports.children[0].children[1].textContent, /Blue/);
  assert.match(elements.hubDetails.textContent, /75%/);
  assert.match(notifications().at(-1), /Detected color: Blue/);
  stateOverride = "unchanged|boot-c-12\n";
  await vm.runInContext("update()", context);
  assert.equal(stateHeaders["X-Lego-Version"], "12");
  assert.equal(stateHeaders["X-Lego-Sequence"], "3");

  const clearedReading = colorReading.split("|");
  clearedReading[7] = ""; clearedReading[8] = ""; clearedReading[9] = "0";
  stateOverride = `delta|boot-c-4|12|3\nrevision|boot-c-13\nversion|13\n${clearedReading.join("|")}\nnotifications|3\n`;
  await vm.runInContext("update()", context);
  assert.equal(elements.ports.children[0].children[1].textContent, "Waiting for reading",
    "an input mode change clears the cached reading without a notification");
  assert.match(notifications().at(-1), /Detected color: Blue/, "old notifications are not rendered twice");
  const priorMissed = notifications().filter(text => /Some notifications were missed/.test(text)).length;
  stateOverride = [
    "delta|boot-c-4|13|3", "revision|boot-c-15", "version|15",
    colorReading.replace("05-00-45-12-09|1", "05-00-45-12-03|8"),
    "missed|7", "notifications|8", "message|7|05-00-45-12-09", "message|8|05-00-45-12-03",
  ].join("\n") + "\n";
  await vm.runInContext("update()", context);
  assert.equal(elements.ports.children[0], colorControl, "a notification gap does not rebuild controls");
  assert.match(elements.ports.children[0].children[1].textContent, /Blue/);
  assert.equal(notifications().filter(text => /Some notifications were missed/.test(text)).length, priorMissed + 1);
  assert.match(notifications().at(-1), /Detected color: Blue/);
  vm.runInContext("render(trainState)", context);
  assert.equal(notifications().filter(text => /Some notifications were missed/.test(text)).length, priorMissed + 1,
    "rerendering must not repeat a gap warning");
  stateOverride = "unchanged|boot-c-15\n";
  await vm.runInContext("update()", context);
  assert.equal(stateHeaders["X-Lego-Sequence"], "8", "a recovered gap advances the notification cursor");
  stateOverride = [
    "delta|boot-c-4|15|8", "revision|boot-c-16", "version|16",
    colorReading.replace("05-00-45-12-09|1", "05-00-45-12-00|0"), "notifications|8",
  ].join("\n") + "\n";
  await vm.runInContext("update()", context);
  assert.match(elements.ports.children[0].children[1].textContent, /Black/,
    "coalesced sensor values update the live reading without another notification");
  assert.equal(notifications().filter(text => /Some notifications were missed/.test(text)).length, priorMissed + 1);
  stateOverride = "delta|boot-c-4|16|8\nrevision|boot-c-17\nversion|17\nmissed|9\nnotifications|10\nmessage|10|05-00-45-12-03\n";
  await vm.runInContext("update()", context);
  assert.match(elements.error.textContent, /invalid state delta/i, "an invalid gap marker invalidates a delta");
  stateOverride = null; state = deltaBase.replace("boot-c-10", "boot-c-17").replace("version|10", "version|17");
  await vm.runInContext("update()", context);
  assert.equal(stateHeader, undefined, "invalid delta forces a full snapshot");
  assert.equal(elements.error.textContent, "");

  deferState = true; state = "delta|boot-c-4|17|1\nrevision|boot-c-18\nversion|18\nnotifications|1\n";
  const oldDelta = vm.runInContext("update()", context);
  elements.connections.value = "101"; await elements.connections.onchange();
  finishState(); await oldDelta;
  assert.equal(elements.status.textContent, "Connected: Beta", "a stale delta cannot undo a hub selection");
  deferState = false;
  console.log("Remote UI motor modes and notification decoding passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
