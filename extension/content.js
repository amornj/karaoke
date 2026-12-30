(() => {
  if (globalThis.__karaokeRelay) return;
  globalThis.__karaokeRelay = true;
  const channel = crypto.randomUUID();
  const codec = import(chrome.runtime.getURL("codec.js"));
  let active = false;
  let currentEpoch = -1;
  let inFlight = false;
  let lastInference = 0;
  const post = message => window.postMessage({ source: "local-karaoke-extension", channel, ...message }, location.origin);
  const status = (text, running = active) => chrome.runtime.sendMessage({
    type: "page-status", active: running, text, inference: lastInference,
  }).catch(() => {});

  window.addEventListener("message", async ({ source, data }) => {
    if (source !== window || data?.source !== "local-karaoke-page" || data.channel !== channel) return;
    if (data.type === "status") {
      active = Boolean(data.active);
      status(data.text);
    } else if (data.type === "reset") {
      currentEpoch = data.epoch;
      // A seek can happen while the previous GPU call is still running. The
      // next window is captured after four seconds, normally enough to drain it.
    } else if (data.type === "chunk" && active && data.epoch === currentEpoch) {
      if (inFlight) {
        post({ type: "error", message: "The local model is behind playback. Close GPU applications and try again." });
        return;
      }
      inFlight = true;
      try {
        const { pcmPacket, toBase64, fromBase64, readPacket } = await codec;
        const packet = pcmPacket(data.sequence, data.samples);
        const result = await chrome.runtime.sendMessage({ type: "separate", audio: toBase64(packet) });
        if (!active || data.epoch !== currentEpoch) return;
        if (!result.ok) throw new Error(result.error);
        lastInference = result.inference;
        post({ type: "result", epoch: data.epoch, sequence: data.sequence,
          samples: readPacket(fromBase64(result.audio), data.sequence) });
        status(`Removing vocals · ${Math.round(lastInference)} ms per window`);
      } catch (error) {
        if (active && data.epoch === currentEpoch) post({ type: "error", message: error.message });
      } finally { inFlight = false; }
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
