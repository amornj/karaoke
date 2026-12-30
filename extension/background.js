import { fromBase64, toBase64 } from "./codec.js";

const BASE = "http://127.0.0.1:8765";
const allowed = url => /^(https:\/\/www\.youtube\.com\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/.test(url || "");
const pending = new Set();
let tokenCache;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.token) tokenCache = changes.token.newValue;
});

async function localFetch(path, options = {}) {
  const token = tokenCache ?? (await chrome.storage.local.get("token")).token;
  tokenCache = token;
  if (!token) throw new Error("Paste your pairing token first.");
  let response;
  try {
    response = await fetch(BASE + path, { ...options, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...options.headers }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new Error("Local service unavailable. Run scripts/start.ps1 and check the terminal.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Local service returned ${response.status}`);
  }
  return response;
}

async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id) throw new Error("Invalid sender");
  const popup = sender.url === chrome.runtime.getURL("popup.html");
  if (message.type === "health" && popup) return (await localFetch("/health")).json();
  if (message.type === "start" && popup) {
    const tab = await chrome.tabs.get(message.tabId);
    if (!allowed(tab.url)) throw new Error("Open a YouTube video or the local demo page first.");
    const health = await (await localFetch("/health")).json();
    if (!health.ready) throw new Error(health.error || "The AI model is still loading. Try again shortly.");
    if (health.stream_protocol !== 3) throw new Error("Restart scripts/start.ps1 to enable the new low-latency engine.");
    await chrome.storage.session.set({ [`tab:${tab.id}`]: { active: false, text: "Connecting…" } });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", files: ["bridge.js"] });
    return chrome.tabs.sendMessage(tab.id, { type: "configure", options: {
      amount: message.options?.amount ?? 1, delay: 0.1,
    },
      worklet: chrome.runtime.getURL("audio-worklet.js") });
  }
  if (message.type === "stop" && popup) return chrome.tabs.sendMessage(message.tabId, { type: "stop" });
  if (message.type === "status" && popup) {
    const key = `tab:${message.tabId}`;
    return (await chrome.storage.session.get(key))[key] || { active: false, text: "Ready when you are" };
  }
  if (message.type === "page-status" && sender.tab && allowed(sender.tab.url)) {
    await chrome.storage.session.set({ [`tab:${sender.tab.id}`]: {
      active: Boolean(message.active), text: String(message.text).slice(0, 240),
      inference: message.inference || 0,
      latency: message.latency || 0,
    } });
    await chrome.action.setBadgeText({ tabId: sender.tab.id, text: message.active ? "ON" : "" });
    await chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#0a8476" });
    return {};
  }
  if (message.type === "separate" && sender.tab && allowed(sender.tab.url)) {
    if (typeof message.audio !== "string" || message.audio.length > 950000) throw new Error("Invalid audio window");
    if (pending.has(sender.tab.id)) throw new Error("The model is behind playback. Close other GPU applications and try again.");
    pending.add(sender.tab.id);
    try {
      if (typeof message.streamId !== "string" || !/^[a-z0-9-]{36}$/.test(message.streamId)) throw new Error("Invalid stream session");
      const response = await localFetch("/separate", { method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Karaoke-Stream": message.streamId }, body: fromBase64(message.audio) });
      return { audio: toBase64(new Uint8Array(await response.arrayBuffer())),
        inference: Number(response.headers.get("X-Inference-Ms")) };
    } finally { pending.delete(sender.tab.id); }
  }
  throw new Error(`Unsupported request: ${message.type} from ${sender.url || sender.origin || "unknown context"}`);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handle(message, sender).then(result => respond({ ok: true, ...result }))
    .catch(error => respond({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove(`tab:${tabId}`));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === "loading") {
    chrome.storage.session.remove(`tab:${tabId}`);
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }
});
