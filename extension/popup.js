const $ = id => document.getElementById(id);
let tabId;
let lastStatus;
let healthGeneration = 0;
let tokenDirty = false;
const setStatus = (text, error = false) => { $("status").textContent = text; $("status").classList.toggle("error", error); };
async function request(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || "Extension did not respond. Reload it at chrome://extensions.");
  return result;
}
async function health() {
  const generation = ++healthGeneration;
  try {
    const result = await request({ type: "health" });
    if (generation !== healthGeneration) return;
    $("device").textContent = result.device;
    $("model").textContent = result.ready ? "htdemucs · ready on this PC" : (result.error || "First launch: downloading / loading weights…");
    $("dot").classList.toggle("ready", result.ready);
    $("pair").textContent = result.ready && !tokenDirty ? "Connected" : "Connect";
    $("pair").classList.toggle("connected", result.ready && !tokenDirty);
    if (result.error) setStatus(result.error, true);
    else if (result.ready && $("status").classList.contains("error")) setStatus("Local engine connected. Ready to remove vocals.");
  } catch (error) {
    if (generation !== healthGeneration) return;
    $("device").textContent = "Audio engine disconnected";
    $("model").textContent = "Run scripts/start.ps1 to connect";
    $("dot").classList.remove("ready");
    $("pair").textContent = "Connect";
    $("pair").classList.remove("connected");
    setStatus(error.message, true);
  }
}
async function saveOptions() {
  const options = { amount: Number($("amount").value) / 100 };
  await chrome.storage.local.set({ options });
  return options;
}
$("amount").addEventListener("input", () => { $("amount-value").textContent = $("amount").value + "%"; });
$("token").addEventListener("input", () => {
  tokenDirty = true;
  $("pair").textContent = "Connect";
  $("pair").classList.remove("connected");
});
$("pair").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (token.length < 32 || token.length > 128) return setStatus("Paste the full token printed by scripts/start.ps1.", true);
  await chrome.storage.local.set({ token });
  tokenDirty = false;
  await health();
});
$("refresh").addEventListener("click", health);
$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  try {
    await request({ type: "start", tabId, options: await saveOptions() });
    setStatus("Connecting audio in this tab…");
  } catch (error) { setStatus(error.message, true); }
  finally { $("start").disabled = false; }
});
$("stop").addEventListener("click", async () => {
  try { await request({ type: "stop", tabId }); setStatus("Original audio restored"); }
  catch { setStatus("No active processor in this tab"); }
});
async function poll() {
  if (!tabId) return;
  try {
    const result = await request({ type: "status", tabId });
    if (result.text !== lastStatus) { lastStatus = result.text; setStatus(result.text); }
  } catch { /* A popup can close while its request is running. */ }
}
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
tabId = tab?.id;
const saved = await chrome.storage.local.get(["token", "options"]);
$("token").value = saved.token || "";
if (saved.options) {
  $("amount").value = saved.options.amount * 100;
  $("amount-value").textContent = $("amount").value + "%";
}
await poll();
await health();
setInterval(poll, 1000);
setInterval(health, 4000);
