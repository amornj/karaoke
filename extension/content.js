(() => {
  if (globalThis.__karaokeRelay) return;
  globalThis.__karaokeRelay = true;
  const channel = crypto.randomUUID();
  const codec = import(chrome.runtime.getURL("codec.js"));
  let active = false;
  let currentEpoch = -1;
  let inFlight = false;
  let lastInference = 0;
  let lastStatusAt = 0;
  let latency = 0;
  let streamId = crypto.randomUUID();
  let queue = [];
  const post = message => window.postMessage({ source: "local-karaoke-extension", channel, ...message }, location.origin);
  const status = (text, running = active) => chrome.runtime.sendMessage({
    type: "page-status", active: running, text, inference: lastInference, latency,
  }).catch(() => {});

  async function pump() {
    if (inFlight) return;
    inFlight = true;
    try {
      while (queue.length) {
        const data = queue.shift();
        if (!active || data.epoch !== currentEpoch) continue;
        try {
          const { pcmPacket, toBase64, fromBase64, readPacket } = await codec;
          const packet = pcmPacket(data.sequence, data.samples, data.realtime);
          const result = await chrome.runtime.sendMessage({ type: "separate", audio: toBase64(packet), streamId });
          if (!active || data.epoch !== currentEpoch) continue;
          if (!result.ok) throw new Error(result.error);
          lastInference = result.inference;
          post({ type: "result", epoch: data.epoch, sequence: data.sequence,
            samples: readPacket(fromBase64(result.audio), data.sequence, data.realtime) });
          if (performance.now() - lastStatusAt > 750) {
            status(`Removing vocals · ${Math.round(lastInference)} ms inference · automatic sync`);
            lastStatusAt = performance.now();
          }
        } catch (error) {
          if (active && data.epoch === currentEpoch) post({ type: "error", message: error.message });
        }
      }
    } finally { inFlight = false; }
  }

  window.addEventListener("message", ({ source, data }) => {
    if (source !== window || data?.source !== "local-karaoke-page" || data.channel !== channel) return;
    if (data.type === "status") {
      active = Boolean(data.active);
      latency = data.latency || latency;
      status(data.text);
    } else if (data.type === "reset") {
      currentEpoch = data.epoch;
      streamId = crypto.randomUUID();
      queue = [];
    } else if (data.type === "chunk" && active && data.epoch === currentEpoch) {
      if (queue.length >= 8) {
        queue = [];
        post({ type: "overload", message: "The local model is behind playback." });
      } else {
        queue.push(data);
        pump();
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "configure") {
      active = true;
      post({ type: "configure", options: message.options, worklet: message.worklet });
      respond({ active: true });
    } else if (message.type === "stop") {
      active = false;
      post({ type: "stop" });
      status("Original audio restored", false);
      respond({ active: false });
    }
  });
})();
