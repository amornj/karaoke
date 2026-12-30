const allowed = url => url?.startsWith("https://www.youtube.com/");


async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id) throw new Error("Invalid sender");
  const popup = sender.url === chrome.runtime.getURL("popup.html");
  if (message.type === "start" && popup) {
    const tab = await chrome.tabs.get(message.tabId);
    if (!allowed(tab.url)) throw new Error("Open a YouTube video first.");
    await chrome.storage.session.set({ [`tab:${tab.id}`]: { active: false, text: "Preparing Chrome WebGPU…" } });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tab.id, { type: "configure", options: message.options,
      worklet: chrome.runtime.getURL("audio-worklet.js") });
  }
  if (popup && ["adjust", "transport", "current"].includes(message.type)) {
    return chrome.tabs.sendMessage(message.tabId, message);
  }
  if (message.type === "stop" && popup) return chrome.tabs.sendMessage(message.tabId, { type: "stop" });
  if (message.type === "status" && popup) {
    const key = `tab:${message.tabId}`;
    const current = (await chrome.storage.session.get(key))[key];
    return current || { active: false, text: "Ready when you are" };
  }
  if (message.type === "page-status" && sender.tab && allowed(sender.tab.url)) {
    await chrome.storage.session.set({ [`tab:${sender.tab.id}`]: {
      active: Boolean(message.active), text: String(message.text).slice(0, 240),
      inference: message.inference || 0,
      missed: message.missed, frames: message.frames,
      latency: message.latency || 0,
    } });
    await chrome.action.setBadgeText({ tabId: sender.tab.id, text: message.active ? "ON" : "" });
    await chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#0a8476" });
    return {};
  }
  throw new Error(`Unsupported request: ${message.type} from ${sender.url || sender.origin || "unknown context"}`);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handle(message, sender).then(result => respond({ ok: !result?.error, ...result }))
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
