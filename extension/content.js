// The model stays warm while YouTube reuses or replaces its media element.
(() => {
  if (globalThis.__karaokeRelay) return;
  globalThis.__karaokeRelay = true;
  const sources = new WeakMap();
  let context, moduleReady, gpu, preparing, session, configuration, observer, pageListeners;
  let generation = 0, epoch = 0, connecting = false, timer;

  function report(text, stats = {}) {
    chrome.runtime.sendMessage({ type: "page-status", activation: configuration?.activation,
      active: Boolean(session), epoch, text,
      latency: session ? Math.round(gpu.info.delay * 1000 / context.sampleRate) : 0,
      ...stats }).catch(() => {});
  }

  function pause() {
    epoch++;
    if (gpu?.attached) gpu.port.postMessage({ type: "pause", epoch });
  }

  function detachPlayer(restore = false) {
    if (!session) return;
    const { node, source, listeners, sessionEffects } = session;
    session = undefined;
    pause();
    listeners.abort();
    sessionEffects.dispose();
    source.disconnect();
    if (restore) source.connect(context.destination);
    node.disconnect();
  }

  function stop(message = "Original audio restored") {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    observer?.disconnect();
    pageListeners?.abort();
    detachPlayer(true);
    gpu?.destroy();
    gpu = preparing = undefined;
    report(message);
    configuration = undefined;
  }

  function reset() {
    if (!session) return;
    if (session.video.paused || session.video.seeking || session.video.readyState < 2) {
      pause();
    } else {
      gpu.port.postMessage({ type: "reset", epoch: ++epoch, amount: configuration.options.amount });
    }
  }

  async function prepareModel(worklet, attempt) {
    context ??= new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    await context.resume();
    if (context.state !== "running") throw new Error("Click play in the player to enable audio.");
    moduleReady ??= context.audioWorklet.addModule(worklet);
    await moduleReady;
    if (attempt !== generation) return;

    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-10px;top:0;width:1px;height:1px;border:none;pointer-events:none";
    frame.src = chrome.runtime.getURL("inference.html");
    const { port1: port, port2 } = new MessageChannel();
    let cancel;
    const model = { port, destroy() { cancel?.(); port.close(); frame.remove(); } };
    gpu = model;
    let startupTimer;
    const ready = new Promise((resolve, reject) => {
      cancel = () => reject(new Error("Model startup cancelled"));
      port.onmessage = ({ data }) => data.type === "ready" ? resolve(data) : reject(new Error(data.message));
      frame.onload = () => frame.contentWindow.postMessage("init", new URL(frame.src).origin, [port2]);
      startupTimer = setTimeout(() => reject(new Error("WebGPU startup timed out")), 60000);
    });
    document.documentElement.append(frame);
    model.info = await ready.finally(() => clearTimeout(startupTimer));
    cancel = undefined;
    if (attempt !== generation) { model.destroy(); return; }

    // Epochs span all media elements in this document. Results from a replaced
    // video can never enter the next player's freshly reset render queue.
    port.onmessage = ({ data }) => {
      if (gpu !== model) return;
      if (data.type === "error") {
        report("AI stopped · " + data.message + " · Restore original audio to retry.");
        port.close();
      } else if (session && data.type === "stats" && data.epoch === epoch) {
        const latency = Math.round(model.info.delay * 1000 / context.sampleRate);
        const text = data.missed / data.frames > 0.1
          ? "GPU overloaded · " + data.missed + "/" + data.frames + " late · close other GPU apps"
          : `WebGPU · ${latency} ms audio buffer · ${data.missed}/${data.frames} late`;
        report(text, { inference: data.inference, missed: data.missed, frames: data.frames,
          underrunSamples: data.underrunSamples, thinSamples: data.thinSamples });
      }
    };
    return model;
  }

  function findPlayer() {
    const media = [...document.querySelectorAll("video,audio")];
    return media.find(el => !el.paused && !el.ended && el.readyState >= 2 && el.clientWidth)
      || media.find(el => !el.paused && !el.ended && el.readyState >= 2);
  }

  function schedule() {
    if (!configuration || timer) return;
    timer = setTimeout(() => { timer = undefined; connectPlayer(); }, 30);
  }

  async function connectPlayer() {
    if (!configuration || connecting) return;
    if (session && !session.video.isConnected) detachPlayer();
    const video = findPlayer();
    if (!video) {
      if (!session) report("Enabled · waiting for the next video");
      return;
    }
    if (session?.video === video) return;

    connecting = true;
    const attempt = generation;
    try {
      if (!preparing) report("Preparing Chrome WebGPU…");
      preparing ??= prepareModel(configuration.worklet, attempt);
      const model = await preparing;
      if (attempt !== generation || !model) return;
      const { effects } = await import(chrome.runtime.getURL("effects.js"));
      if (attempt !== generation) return;
      if (!video.isConnected || video !== findPlayer()) { schedule(); return; }

      detachPlayer();
      const node = new AudioWorkletNode(context, "local-karaoke", {
        processorOptions: { delay: model.info.delay },
        outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
      });
      let source = sources.get(video);
      if (!source) {
        source = context.createMediaElementSource(video);
        sources.set(video, source);
      }
      // Keep a new player silent until its AI port is attached and reset.
      source.disconnect();
      source.connect(node);
      const listeners = new AbortController();
      const sessionEffects = effects(context, node, video, listeners);
      const player = { node, source, listeners, sessionEffects, video };
      session = player;
      await sessionEffects.update(configuration.options);
      if (attempt !== generation || session !== player) return;

      node.onprocessorerror = () => {
        if (session === player) report("Audio processing stopped. Restore original audio to retry.");
      };
      for (const event of ["seeking", "playing", "ratechange", "loadedmetadata"]) {
        video.addEventListener(event, reset, { signal: listeners.signal });
      }
      for (const event of ["pause", "emptied", "ended"]) {
        video.addEventListener(event, pause, { signal: listeners.signal });
      }
      model.port.postMessage({ type: "attach" }, [node.port]);
      model.attached = true;
      reset();
      report("Connected · WebGPU · continuous in this tab");
    } catch (error) {
      if (attempt === generation) stop(error.message);
    } finally {
      connecting = false;
      // A stop/start or a second player swap may occur during async setup.
      if (configuration && (attempt !== generation || findPlayer() !== session?.video)) schedule();
    }
  }

  function configure(message) {
    if (configuration?.activation === message.activation) { schedule(); return; }
    if (configuration || gpu) stop();
    configuration = message;
    generation++;
    pageListeners = new AbortController();
    const options = { capture: true, signal: pageListeners.signal };
    for (const event of ["play", "playing", "loadedmetadata", "emptied", "ended"]) {
      document.addEventListener(event, schedule, options);
    }
    document.addEventListener("yt-navigate-start", pause, options);
    document.addEventListener("yt-navigate-finish", () => { reset(); schedule(); }, options);
    document.addEventListener("yt-page-data-updated", schedule, options);
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    report("Enabled · waiting for playback");
    schedule();
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "current") {
      respond({ options: configuration?.options });
    } else if (message.type === "configure") {
      configure(message);
      respond({ active: Boolean(session), enabled: true });
    } else if (message.type === "adjust" || message.type === "transport") {
      if (!configuration) { respond({ error: "Enable processing first" }); return; }
      if (message.type === "adjust") configuration.options = message.options;
      const task = message.type === "adjust"
        ? session?.sessionEffects.update(message.options)
        : Promise.resolve().then(() => session?.sessionEffects.transport(message.action));
      Promise.resolve(task).then(result => respond(result || { active: Boolean(session) }))
        .catch(error => respond({ error: error.message }));
      return true;
    } else if (message.type === "stop") {
      stop();
      respond({ active: false });
    }
  });
})();
