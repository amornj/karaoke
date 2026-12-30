// Isolated content script. The page never handles model data or audio packets.
(() => {
  if (globalThis.__karaokeRelay) return;
  globalThis.__karaokeRelay = true;
  const sources = new WeakMap();
  let context, moduleReady, gpu, session;
  let generation = 0;
  let bufferSamples;

  function report(text, stats = {}) {
    chrome.runtime.sendMessage({ type: "page-status", active: Boolean(session), text,
      latency: session ? Math.round(bufferSamples*1000 / context.sampleRate) : 0, ...stats }).catch(() => {});
  }

  function stop(message = "Original audio restored") {
    generation++;
    if (session) {
      const { node, source, listeners, sessionEffects } = session;
      session = undefined;
      listeners.abort();
      sessionEffects.dispose();
      source.disconnect();
      source.connect(context.destination);
      node.disconnect();
    }
    gpu?.destroy();
    gpu = undefined;
    report(message);
  }

  async function start({ options, worklet }) {
    if (session || gpu) stop();
    const attempt = ++generation;
    const media = [...document.querySelectorAll("video,audio")].filter(el => el.readyState >= 1);
    const video = media.find(el => !el.paused && el.clientWidth) || media.find(el => !el.paused) || media[0];
    if (!video || video.paused) throw new Error("Press play in the player first.");
    report("Preparing Chrome WebGPU…");
    context ??= new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    await context.resume();
    if (context.state !== "running") throw new Error("Click play in the player and try again.");
    moduleReady ??= context.audioWorklet.addModule(worklet);
    await moduleReady;
    if (attempt !== generation) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden","true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-10px;top:0;width:1px;height:1px;border:none;pointer-events:none";

    frame.src = chrome.runtime.getURL("inference.html");
    const { port1: port, port2 } = new MessageChannel();
    const model = { port, destroy() { port.close(); frame.remove(); } };
    gpu = model;
    let startupTimer;
    const ready = new Promise((resolve, reject) => {
      port.onmessage = ({ data }) => data.type === "ready" ? resolve(data) : reject(new Error(data.message));
      frame.onload = () => frame.contentWindow.postMessage("init", new URL(frame.src).origin, [port2]);
      startupTimer = setTimeout(() => reject(new Error("WebGPU startup timed out")), 60000);
    });
    document.documentElement.append(frame);
    const info = await ready.finally(() => clearTimeout(startupTimer));
    if (!video.isConnected) { model.destroy(); throw new Error("Player changed. Start again."); }
    if (generation !== attempt) { model.destroy(); return; }
    bufferSamples = info.delay;
    const node = new AudioWorkletNode(context, "local-karaoke", {
      processorOptions: { delay: bufferSamples }, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
    });
    const { effects } = await import(chrome.runtime.getURL("effects.js"));
    if (generation !== attempt) return;
    let source = sources.get(video);
    if (!source) {
      source = context.createMediaElementSource(video);
      sources.set(video, source);
      source.connect(context.destination);
    }
    const listeners = new AbortController();
    const sessionEffects = effects(context, node, video, listeners);
    session = { node, source, listeners, sessionEffects, options };
    await sessionEffects.update(options);
    if (generation !== attempt) return;
    let epoch = 0;
    const latency = Math.round(bufferSamples*1000 / context.sampleRate);
    const reset = () => {
      if (video.paused) { port.postMessage({ type: "pause", epoch: ++epoch }); return; }
      port.postMessage({ type: "reset", epoch: ++epoch, amount: session.options.amount });
    };
    // Transfer the render port directly to the extension frame. A busy YouTube
    // main thread cannot delay either leg of the AI exchange.
    node.onprocessorerror = () => {
      if (session?.node === node) report("Audio processing stopped. Restore original audio to retry.");
    };
    port.onmessage = ({ data }) => {
      if (session?.node !== node) return;
      if (data.type === "error") {
        report("AI stopped · " + data.message + " · Restore original audio to retry.");
        port.close();
        return;
      }
      if (data.type === "stats" && data.epoch === epoch) {
        const text = data.missed / data.frames > 0.1
          ? "GPU overloaded · " + data.missed + "/" + data.frames + " late · close other GPU apps"
          : `WebGPU · ${latency} ms audio buffer · ${data.missed}/${data.frames} late`;
        report(text,
          { inference: data.inference, missed: data.missed, frames: data.frames });
      }
    };
    for (const event of ["seeking", "playing", "ratechange"]) {
      video.addEventListener(event, reset, { signal: listeners.signal });
    }
    video.addEventListener("pause", () => {
      port.postMessage({ type: "pause", epoch: ++epoch });
    }, { signal: listeners.signal });
    document.addEventListener("yt-navigate-start", () => stop("Page changed. Enable on the next video."),
      { signal: listeners.signal });
    port.postMessage({ type: "attach" }, [node.port]);
    reset();
    source.disconnect();
    source.connect(node);
    report(`Connected · WebGPU · ${info.name} · ${latency} ms audio buffer`);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "current") {
      respond({ options: session?.options });
    } else if (message.type === "configure") {
      const starting = start(message);
      const current = generation;
      starting.catch(error => { if (current === generation) stop(error.message); });
      respond({ active: true });
    } else if (message.type === "adjust" || message.type === "transport") {
      if (!session) { respond({ error: "Enable processing first" }); return; }
      if (message.type === "adjust") session.options = message.options;
      const task = message.type === "adjust" ? session.sessionEffects.update(message.options)
        : Promise.resolve().then(() => session.sessionEffects.transport(message.action));
      task.then(result => respond(result || { active: true })).catch(error => respond({ error: error.message }));
      return true;
    } else if (message.type === "stop") {
      stop();
      respond({ active: false });
    }
  });
})();
