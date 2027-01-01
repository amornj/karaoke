import {createGpuHost} from './gpu-host.js';
const allowed = url => url?.startsWith("https://www.youtube.com/");
const commands = new Map();
const stateKey = tabId => `tab:${tabId}`;
const controlKey = tabId => `enabled:${tabId}`;
const gpuHost=createGpuHost(controlFor,allowed);

// Order navigation, start, adjustment and stop for each tab. A navigation
// already in progress cannot re-enable a tab after the user presses Stop.
function inTab(tabId, action) {
  const task = (commands.get(tabId) || Promise.resolve()).catch(() => {}).then(action);
  commands.set(tabId, task);
  task.finally(() => { if (commands.get(tabId) === task) commands.delete(tabId); }).catch(() => {});
  return task;
}

async function controlFor(tabId) {
  const key = controlKey(tabId);
  return (await chrome.storage.session.get(key))[key];
}

async function setState(tabId, state, enabled) {
  await chrome.storage.session.set({ [stateKey(tabId)]: state });
  await chrome.action.setBadgeText({ tabId, text: enabled ? "ON" : "" });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0a8476" });
}

async function configureTab(tabId, control) {
  const tab = await chrome.tabs.get(tabId);
  if (!allowed(tab.url)) throw new Error("Open a YouTube video first.");
  const [injected] = await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  // A loading notification does not identify a new document. Keep the live
  // worker until injection confirms that the top-level document changed.
  const changed = control.documentId !== injected.documentId;
  if (changed) await gpuHost.release(tabId);
  control = { ...control, documentId: injected.documentId };
  await chrome.storage.session.set({ [controlKey(tabId)]: control });
  if (changed) await setState(tabId, { active: false, documentId: injected.documentId, text: "Preparing Chrome WebGPU…" }, true);
  return chrome.tabs.sendMessage(tabId, {
    type: "configure", activation: control.activation, options: control.options,
    worklet: chrome.runtime.getURL("audio-worklet.js"),
  }, { documentId: injected.documentId });
}

async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id) throw new Error("Invalid sender");
  if(message.type==='gpu-prepare')return inTab(sender.tab?.id,()=>gpuHost.prepare(sender));
  if(message.type==='gpu-release' && gpuHost.isBridge(sender)) {
    await gpuHost.release(sender.tab.id,message.sessionId);return {};
  }
  const popup = sender.url === chrome.runtime.getURL("popup.html");
  if (message.type === "start" && popup) {
    return inTab(message.tabId, async () => {
      const tab = await chrome.tabs.get(message.tabId);
      if (!allowed(tab.url)) throw new Error("Open a YouTube video first.");
      const control = { activation: crypto.randomUUID(), options: message.options };
      await chrome.storage.session.set({ [controlKey(tab.id)]: control });
      await setState(tab.id, { active: false, text: "Preparing Chrome WebGPU…" }, true);
      try {
        return await configureTab(tab.id, control);
      } catch (error) {
        await setState(tab.id, { active: false, text: error.message }, true);
        throw error;
      }
    });
  }
  if (message.type === "stop" && popup) {
    return inTab(message.tabId, async () => {
      await chrome.storage.session.remove(controlKey(message.tabId));
      await gpuHost.release(message.tabId);
      await chrome.tabs.sendMessage(message.tabId, { type: "stop" }).catch(() => {});
      await setState(message.tabId, { active: false, text: "Original audio restored" }, false);
      return { active: false, enabled: false };
    });
  }
  if (message.type === "adjust" && popup) {
    return inTab(message.tabId, async () => {
      const control = await controlFor(message.tabId);
      if (!control) throw new Error("Enable processing first");
      await chrome.storage.session.set({ [controlKey(message.tabId)]: { ...control, options: message.options } });
      return chrome.tabs.sendMessage(message.tabId, message).catch(() => ({ active: false, enabled: true }));
    });
  }
  if (message.type === "current" && popup) {
    return { options: (await controlFor(message.tabId))?.options };
  }
  if (message.type === "transport" && popup) return chrome.tabs.sendMessage(message.tabId, message);
  if (message.type === "status" && popup) {
    const key = stateKey(message.tabId);
    const [states, control] = await Promise.all([chrome.storage.session.get(key), controlFor(message.tabId)]);
    return { ...(states[key] || { active: false, text: "Ready when you are" }), enabled: Boolean(control) };
  }
  if (message.type === "page-status" && sender.tab && allowed(sender.tab.url)) {
    return inTab(sender.tab.id, async () => {
      const control = await controlFor(sender.tab.id);
      if (!control || control.activation !== message.activation || control.documentId !== sender.documentId) return {};
      await setState(sender.tab.id, {
        active: Boolean(message.active), text: String(message.text).slice(0, 240),
        documentId: sender.documentId,
        activation: message.activation,
        epoch: message.epoch,
        inference: message.inference || 0, missed: message.missed, frames: message.frames,
        underrunSamples: message.underrunSamples, thinSamples: message.thinSamples,
        latency: message.latency || 0,
        hop: message.hop || 0,
        benchmark: message.benchmark || 0,
      }, true);
      return {};
    });
  }
  throw new Error("Unsupported request");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if(message.target==='gpu-host')return;
  handle(message, sender).then(result => respond({ ok: !result?.error, ...result }))
    .catch(error => respond({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  inTab(tabId, async() => {
    await gpuHost.release(tabId);
    await chrome.storage.session.remove([stateKey(tabId), controlKey(tabId)]);
  }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "loading" && change.status !== "complete") return;
  inTab(tabId, async () => {
    const control = await controlFor(tabId);
    if (!control) return;
    if (!allowed(tab.url)) {
      await gpuHost.release(tabId);
      await chrome.storage.session.remove([stateKey(tabId), controlKey(tabId)]);
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }
    if (change.status === "loading") {
      // Ads, provisional/cancelled loads and same-document transitions must
      // not disconnect an otherwise playing page. A real new document is
      // reconciled on completion; pagehide also releases its old bridge.
      return;
    } else {
      try { await configureTab(tabId, control); }
      catch (error) { await setState(tabId, { active: false, text: error.message }, true); }
    }
  }).catch(() => {});
});
