// The model stays warm while YouTube reuses or replaces its media element.
(() => {
  if (globalThis.__karaokeRelay) return;
  globalThis.__karaokeRelay = true;
  const sources = new WeakMap();
  const captured = new Set();
  let context, moduleReady, gpu, preparing, session, configuration, observer, pageListeners;
  let generation = 0, epoch = 0, connecting = false, timer, watchdog, healthCheck;
  let processing = false, resuming;
  let lastProgress = 0, recoveries = [];

  function report(text, stats = {}) {
    chrome.runtime.sendMessage({ type: "page-status", activation: configuration?.activation,
      active: Boolean(session), epoch, text,
      latency: session ? Math.round(gpu.info.delay * 1000 / context.sampleRate) : 0,
      hop: session ? gpu.info.hop : 0,
      benchmark: session ? gpu.info.benchmark : 0,
      ...stats }).catch(() => {});
  }

  function pause() {
    if (!processing) return;
    processing = false;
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
    clearInterval(watchdog);
    clearTimeout(healthCheck);
    timer = undefined;
    watchdog = undefined;
    healthCheck = undefined;
    observer?.disconnect();
    pageListeners?.abort();
    detachPlayer();
    // A previous main player can be detached during an ad and return later.
    // Restore every still-live captured element, including that hidden player.
    for (const reference of captured) {
      const video = reference.deref();
      const source = video && sources.get(video)?.source;
      if (source) { source.disconnect(); source.connect(context.destination); }
    }
    captured.clear();
    gpu?.destroy();
    gpu = preparing = undefined;
    report(message);
    configuration = undefined;
  }

  function reset() {
    if (!session) return;
    if (!playable(session.video) || context.state !== "running") {
      pause();
      if (playable(session.video)) resumeContext();
    } else {
      processing = true;
      lastProgress = context.currentTime;
      gpu.port.postMessage({ type: "reset", epoch: ++epoch, amount: configuration.options.amount });
    }
  }

  function playable(video) {
    return video?.isConnected && !video.paused && !video.ended && !video.seeking && video.readyState >= 2;
  }

  function resumeContext() {
    if (!configuration || !context || context.state === "running" || resuming) return;
    if (context.state === "closed") {
      report("Audio context closed · refresh YouTube to reconnect.");
      return;
    }
    const attempt = generation;
    const task = resuming = context.resume();
    task.then(() => {
      if (attempt === generation && configuration) { resumePlayback(); schedule(); }
    }).catch(error => {
      if (attempt === generation && configuration) report("Audio paused · click Play to reconnect · " + error.message);
    }).finally(() => { if (resuming === task) resuming = undefined; });
  }

  function resumePlayback() {
    if (!configuration || !session) return;
    if (!playable(session.video)) { pause(); return; }
    if (!processing || context.state !== "running") reset();
  }

  function mediaActivity(event) {
    if (event.target === session?.video) resumePlayback();
    if (!session || !session.video.isConnected || event.target !== session.video) schedule();
  }

  function reconnect(reason) {
    if (!configuration) return;
    const now = performance.now();
    recoveries = recoveries.filter(time => now-time < 60000);
    if (recoveries.length >= 2) {
      stop("AI could not reconnect · original audio restored · press Restore, then start again · " + reason);
      return;
    }
    recoveries.push(now);
    generation++;
    detachPlayer();
    gpu?.destroy();
    gpu = preparing = undefined;
    report("Reconnecting AI · " + reason);
    schedule();
  }

  function checkPlayback() {
    resumePlayback();
    schedule();
    if (!session || !processing || context.state !== "running" || !playable(session.video) ||
        context.currentTime-lastProgress < 6 || healthCheck) return;
    const model = gpu, progress = lastProgress, currentEpoch = epoch;
    // Allow queued stats to arrive after a busy page before rebuilding a
    // genuinely stalled worker. A suspended audio clock never triggers this.
    healthCheck = setTimeout(() => {
      healthCheck = undefined;
      if (configuration && gpu === model && epoch === currentEpoch && lastProgress === progress &&
          processing && context.state === "running" && playable(session?.video)) reconnect("audio stream stopped");
    }, 1000);
  }

  async function prepareModel(worklet, attempt) {
    context ??= new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    context.addEventListener("statechange", () => {
      if (context.state !== "running") pause();
      resumePlayback();
    }, { signal: pageListeners.signal });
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
        reconnect(data.message);
      } else if (session && data.type === "stats" && data.epoch === epoch) {
        lastProgress = context.currentTime;
        const latency = Math.round(model.info.delay * 1000 / context.sampleRate);
        const timing = `AI ${Math.round(data.inference)}/${model.info.hop || 100} ms`;
        const text = data.missed / data.frames > 0.1
          ? `GPU overloaded · ${timing} · ${data.missed}/${data.frames} late`
          : `WebGPU · ${timing} · ${latency} ms audio buffer · ${data.missed}/${data.frames} late`;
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
    if (session?.video === video) { resumePlayback(); return; }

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
        processorOptions: { delay: model.info.delay, profile: model.info.profile },
        outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
      });
      let record = sources.get(video);
      if (!record) {
        record = { source: context.createMediaElementSource(video), reference: new WeakRef(video) };
        sources.set(video, record);
      }
      const source = record.source;
      captured.add(record.reference);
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
        if (session === player) reconnect("audio processor stopped");
      };
      for (const event of ["seeking", "ratechange", "loadedmetadata"]) {
        video.addEventListener(event, reset, { signal: listeners.signal });
      }
      for (const event of ["playing", "seeked", "canplay", "loadeddata"]) {
        video.addEventListener(event, resumePlayback, { signal: listeners.signal });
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
    recoveries = [];
    generation++;
    pageListeners = new AbortController();
    const options = { capture: true, signal: pageListeners.signal };
    for (const event of ["play", "playing", "seeked", "canplay", "loadeddata", "loadedmetadata", "emptied", "ended", "timeupdate"]) {
      document.addEventListener(event, mediaActivity, options);
    }
    document.addEventListener("yt-navigate-start", pause, options);
    document.addEventListener("yt-navigate-finish", () => { reset(); schedule(); }, options);
    document.addEventListener("yt-page-data-updated", schedule, options);
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    // This timer reconciles player/context state only. Audio samples still
    // flow directly between the worklet and GPU worker without page timers.
    watchdog = setInterval(checkPlayback, 1000);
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
