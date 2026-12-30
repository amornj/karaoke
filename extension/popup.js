const $ = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = tab?.id;
const url = new URL(tab?.url || "about:blank");
const song = url.searchParams.get("v") || url.pathname.match(/^\/shorts\/([\w-]+)/)?.[1];
const key = song ? "track:" + song : "options";
const defaults = { amount: 1, pitch: 0, formants: true, eq: Array(8).fill(0),
  low: 10, high: 21000, room: 0, hall: 0, chorus: 0, volume: 100, mode: "Natural" };
const saved = await chrome.storage.local.get([key, "options"]);
let options = { ...structuredClone(defaults), ...(saved[key] || { amount: saved.options?.amount ?? 1 }) };
let available = false, running = false, previous, timer;
const status = (message, error = false) => {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
};
async function send(type, extra = {}) {
  const response = await chrome.runtime.sendMessage({ type, tabId, ...extra });
  if (!response?.ok) throw new Error(response?.error || "Reload the extension and refresh the video.");
  return response;
}

function change() {
  clearTimeout(timer);
  if (running) timer = setTimeout(() => send("adjust", { options }).catch(e => status(e.message, true)), 45);
}
function range(group, id, label, min, max, unit) {
  const row = document.createElement("label");
  row.htmlFor = id;
  row.textContent = label;
  const value = document.createElement("output");
  value.id = id + "-value";
  const input = document.createElement("input");
  input.id = id;
  input.type = "range";
  input.min = min;
  input.max = max;
  input.dataset.unit = unit;
  row.append(value);
  const wrap = document.createElement("div");
  wrap.append(row, input);
  $(group).append(wrap);
}
[63,125,250,500,1000,2000,4000,8000].forEach((hz,i) =>
  range("equalizer","eq"+i,hz+" Hz",-12,12," dB"));
range("equalizer","low","Low cut",10,500," Hz");
range("equalizer","high","High cut",2000,21000," Hz");
range("space","room","Room",0,100,"%");
range("space","hall","Hall",0,100,"%");
range("space","chorus","Chorus",0,100,"%");
range("space","volume","Output",0,125,"%");
const sliders = [...document.querySelectorAll("input[type=range]")];
function display(input) {
  const id = input.id;
  $(id+"-value").textContent = id === "pitch" ? Number(input.value).toFixed(2) : input.value + (input.dataset.unit || "%");
}
function refresh() {
  for (const input of sliders) {
    const id = input.id;
    input.value = id === "amount" ? options.amount*100 : id.startsWith("eq") ? options.eq[Number(id[2])] : options[id];
    display(input);
  }
  $("mode").value = options.mode;
  $("formants").checked = options.formants;
}
for (const input of sliders) input.oninput = () => {
  const id = input.id;
  if (id === "amount") options.amount = input.value / 100;
  else if (id.startsWith("eq")) options.eq[Number(id[2])] = +input.value;
  else options[id] = +input.value;
  if (!["amount","pitch","volume"].includes(id)) options.mode = $("mode").value = "Custom";
  display(input);
  change();
};
for (const [id, delta] of [["down",-1],["up",1]]) $(id).onclick = () => {
  $("pitch").value = options.pitch + delta;
  $("pitch").oninput();
};
$("formants").onchange = () => { options.formants = $("formants").checked; change(); };
const modes = {
  Warm: { eq: [2,3,2,1,0,-1,-2,-1], room: 8 },
  Bright: { eq: [-1,0,0,-1,1,2,3,2] },
  Studio: { room: 12, low: 40, chorus: 4 },
  Concert: { hall: 28, room: 8, chorus: 12, low: 55 },
};
$("mode").onchange = () => {
  const mode = $("mode").value;
  if (mode === "Custom") return;
  const { pitch, amount, formants, volume } = options;
  options = { ...structuredClone(defaults), ...structuredClone(modes[mode] || {}), mode, pitch, amount, formants, volume };
  refresh();
  change();
};
$("save").onclick = async () => {
  await chrome.storage.local.set({ [key]: options });
  $("loop").textContent = song ? "Saved for this video" : "Saved as defaults";
};
$("reset").onclick = async () => {
  options = structuredClone(defaults);
  await chrome.storage.local.remove(key);
  refresh();
  change();
};
for (const button of document.querySelectorAll("[data-action]")) button.onclick = async () => {
  try {
    const result = await send("transport", { action: button.dataset.action });
    if (result.note) $("loop").textContent = result.note;
  } catch (error) { $("loop").textContent = error.message; }
};
$("start").onclick = async () => {
  $("start").disabled = true;
  try {
    await send("start", { options });
    status("Preparing WebGPU…");
    previous = "";
    await chrome.storage.local.set({ options: { amount: options.amount } });
  } catch (error) { status(error.message, true); $("start").disabled = false; }
};
$("stop").onclick = async () => {
  try { await send("stop"); status("Original audio restored"); }
  catch { status("No active processor in this tab"); }
};
async function poll() {
  try {
    const result = await send("status");
    running = result.active;
    $("start").disabled = running || !available || result.text.startsWith("Preparing");
    if (running) $("connection").textContent = "Connected";
    if (result.text !== previous) { previous = result.text; status(result.text); }
  } catch { /* Popup closed. */ }
}
async function health() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  available = Boolean(adapter);
  $("connection").textContent = adapter ? "Connected" : "WebGPU unavailable";
  $("start").disabled = !adapter || running || previous?.startsWith("Preparing");
};
await poll();
if (running) {
  const live = await send("current").catch(() => ({}));
  if (live.options) options = { ...structuredClone(defaults), ...live.options };
}
refresh();
await health();
setInterval(poll, 1000);
