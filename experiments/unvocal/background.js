// Experimental single-tab capture. No content script or website DOM access.
const key = 'unvocal-session';
let state = { enabled: false, text: 'Ready when you are' };
const restored = chrome.storage.session.get(key).then(saved => { state = saved[key] || state; });
let queue = Promise.resolve();
const serial = task => { const next = queue.catch(() => {}).then(task); queue = next; return next; };
const contexts = () => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });

async function publish(next) {
  state = next;
  await chrome.storage.session.set({ [key]: next });
  if (Number.isInteger(next.tabId)) {
    await chrome.action.setBadgeText({ tabId: next.tabId, text: next.enabled ? 'ON' : '' }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ tabId: next.tabId, color: '#0a8476' }).catch(() => {});
  }
}

async function stop(text = 'Original audio restored') {
  const previous = state;
  // Invalidate first: late startup/status messages cannot re-enable capture.
  await publish({ enabled: false, active: false, tabId: previous.tabId, text });
  if ((await contexts()).length) {
    await chrome.runtime.sendMessage({ target: 'unvocal-host', type: 'stop' }).catch(() => {});
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

async function handle(message, sender) {
  await restored;
  if (sender.id !== chrome.runtime.id) throw Error('Invalid sender');
  if (message.target === 'unvocal-background' && sender.url === chrome.runtime.getURL('offscreen.html')) {
    return serial(async () => {
      if (!state.enabled || message.id !== state.id) return {};
      await publish({ ...state, ...message.status });
      if (!state.enabled && (await contexts()).length) await chrome.offscreen.closeDocument().catch(() => {});
      return {};
    });
  }
  if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('Open the extension controls first');
  if (message.type === 'status' || message.type === 'current') {
    // Storage survives a service-worker restart; the stream lives in offscreen.
    if (state.enabled && !(await contexts()).length) await stop('Audio connection closed · start again');
    const selected = state.enabled && state.tabId === message.tabId;
    return { ...state, enabled: selected, active: selected && state.active,
      elsewhere: state.enabled && !selected,
      text: state.enabled && !selected ? 'Active in another tab · start here to switch' : state.text };
  }
  if (message.type === 'start') return serial(async () => {
    const tab = await chrome.tabs.get(message.tabId);
    if (!/^https?:\/\//.test(tab.url || '')) throw Error('Open a music website first');
    await stop();
    try {
      // Chrome checks that the user invoked this extension for this tab.
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA', 'WORKERS'],
        justification: 'Process the user-selected tab audio locally with the bundled AI model.' });
      const next = { id: crypto.randomUUID(), tabId: tab.id, enabled: true, active: false,
        options: message.options, text: 'Preparing AI · original audio continues' };
      await publish(next);
      await chrome.runtime.sendMessage({ target: 'unvocal-host', type: 'start', ...next, streamId });
      return { enabled: true };
    } catch (error) { await stop(error.message); throw error; }
  });
  if (message.type === 'stop') return serial(async () => { await stop(); return { enabled: false }; });
  if (message.type === 'adjust') return serial(async () => {
    if (!state.enabled || state.tabId !== message.tabId) throw Error('Enable processing in this tab first');
    await publish({ ...state, options: message.options });
    return chrome.runtime.sendMessage({ target: 'unvocal-host', type: 'adjust', id: state.id, options: message.options });
  });
  throw Error('Unsupported request');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target === 'unvocal-host') return;
  handle(message, sender).then(result => respond({ ok: true, ...result }))
    .catch(error => respond({ ok: false, error: error.message }));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  serial(async () => { await restored; if (state.enabled && state.tabId === tabId) await stop('Tab closed'); }).catch(() => {});
});
