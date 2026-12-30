// This runs inside the media tab. No pairing token, network access or Chrome API
// is exposed here. Rendering here keeps processed audio in the mirrored tab.
(() => {
  if (window.__localKaraokeBridge) return;
  window.__localKaraokeBridge = true;
  const sources = new WeakMap();
  let context;
  let moduleLoaded = false;
  let node;
  let currentSource;
  let video;
  let active = false;
  let channel;
  let epoch = 0;
  let options = {};
  let removeListeners = () => {};
  let preview;
  let startGeneration = 0;

  const send = data => window.postMessage({ source: "local-karaoke-page", channel, ...data }, location.origin);
  function report(text) {
    send({ type: "status", active, text, latency: Math.round((options.delay || 0) * 1000) });
  }

  class DelayedVideo {
    constructor(media, delay) {
      this.media = media;
      this.delay = delay * 1000;
      this.frames = [];
      this.disposed = false;
      this.canvas = document.createElement("canvas");
      this.canvas.dataset.localKaraokeVideo = "true";
      const ratio = (media.videoHeight || 720) / (media.videoWidth || 1280);
      this.maxFrames = Math.ceil((delay + 0.15) * 60) + 3;
      const budgetWidth = Math.sqrt(96 * 1024 * 1024 / (this.maxFrames * 4 * ratio));
      this.canvas.width = Math.max(2, Math.floor(Math.min(media.videoWidth || 1280, 1920, budgetWidth)));
      this.canvas.height = Math.max(2, Math.floor(this.canvas.width * ratio));
      this.canvas.style.cssText = "position:absolute;pointer-events:none;z-index:1;object-fit:contain;opacity:0";
      // Stay in the video's own container, below YouTube's caption and control
      // layers. A document-level canvas would cover subtitle/settings buttons.
      this.parent = media.parentElement;
      this.oldPosition = this.parent.style.position;
      this.positionChanged = getComputedStyle(this.parent).position === "static";
      if (this.positionChanged) this.parent.style.position = "relative";
      this.parent.append(this.canvas);
      this.draw = this.canvas.getContext("2d", { alpha: false });
      // Display the current picture immediately. Never replace it with a black
      // buffering screen, even during a seek or automatic latency adjustment.
      try {
        if (media.readyState >= 2 && media.videoWidth) {
          this.draw.drawImage(media, 0, 0, this.canvas.width, this.canvas.height);
          this.canvas.style.opacity = "1";
        }
      } catch { /* The original picture remains visible until a frame is ready. */ }
      this.capture = this.capture.bind(this);
      this.render = this.render.bind(this);
      this.scheduleCapture();
      this.animation = requestAnimationFrame(this.render);
    }

    scheduleCapture() {
      if (this.disposed) return;
      if (this.media.requestVideoFrameCallback) this.callback = this.media.requestVideoFrameCallback(this.capture);
      else this.fallback = requestAnimationFrame(this.capture);
    }

    async capture(now) {
      this.scheduleCapture();
      if (this.disposed || this.pending || this.media.paused || this.media.readyState < 2 || !this.media.videoWidth) return;
      this.pending = true;
      try {
        const image = await createImageBitmap(this.media, { resizeWidth: this.canvas.width,
          resizeHeight: this.canvas.height, resizeQuality: "low" });
        if (this.disposed) image.close();
        else {
          this.frames.push({ at: now, image });
          while (this.frames.length > this.maxFrames) this.frames.shift().image.close();
        }
      } catch {
        if (!this.disposed) report("Video delay unavailable for this player; audio processing continues");
        this.dispose();
      } finally { this.pending = false; }
    }

    render(now) {
      if (this.disposed) return;
      const rect = this.media.getBoundingClientRect();
      const parent = this.parent.getBoundingClientRect();
      Object.assign(this.canvas.style, { left: rect.left - parent.left + this.parent.scrollLeft + "px", top: rect.top - parent.top + this.parent.scrollTop + "px",
        width: rect.width + "px", height: rect.height + "px" });
      let due;
      while (this.frames.length && this.frames[0].at <= now - this.delay) {
        if (due) due.image.close();
        due = this.frames.shift();
      }
      if (due) {
        this.draw.drawImage(due.image, 0, 0);
        this.canvas.style.opacity = "1";
        this.canvas.dataset.presentedFrames = String((Number(this.canvas.dataset.presentedFrames) || 0) + 1);
        due.image.close();
      }
      this.animation = requestAnimationFrame(this.render);
    }

    dispose() {
      this.disposed = true;
      if (this.callback !== undefined) this.media.cancelVideoFrameCallback(this.callback);
      cancelAnimationFrame(this.fallback);
      cancelAnimationFrame(this.animation);
      for (const frame of this.frames) frame.image.close();
      this.frames = [];
      this.canvas.remove();
      if (this.positionChanged) this.parent.style.position = this.oldPosition;
    }
  }

  function reset(running) {
    epoch++;
    preview?.dispose();
    preview = undefined;
    node?.port.postMessage({ type: "reset", epoch, active: running, amount: options.amount,
      delay: options.delay, realtime: options.realtime });
    send({ type: "reset", epoch });
    if (running && video instanceof HTMLVideoElement && video.videoWidth) {
      preview = new DelayedVideo(video, options.delay);
    }
  }

  function increaseHeadroom(message) {
    send({ type: "timing", reason: message, latency: Math.round(options.delay * 1000) });
    if (active && options.realtime && options.delay < 0.5) {
      options.delay = Math.min(0.5, Math.round((options.delay + 0.05) * 1000) / 1000);
      reset(!video.paused);
      report(`Automatically adjusting audio timing · ${Math.round(options.delay * 1000)} ms`);
    } else stop(message + " Original audio restored.");
  }

  function stop(message = "Original audio restored") {
    startGeneration++;
    active = false;
    removeListeners();
    reset(false);
    if (currentSource) {
      currentSource.disconnect();
      currentSource.connect(context.destination);
      currentSource = undefined;
    }
    if (node) {
      node.disconnect();
      node.port.close();
      node = undefined;
    }
    report(message);
  }

  async function start(data) {
    if (active || node) stop();
    const generation = ++startGeneration;
    options = {
      delay: Math.max(0.1, Math.min(0.5, Number(data.options?.delay) || 0.1)),
      amount: Math.max(0, Math.min(1, Number(data.options?.amount ?? 1))),
      realtime: true,
    };
    const candidates = [...document.querySelectorAll("video,audio")].filter(el => el.readyState >= 1);
    video = candidates.find(el => !el.paused && el.getBoundingClientRect().width > 0) || candidates.find(el => !el.paused) || candidates[0];
    if (!video) throw new Error("Start a video first, then enable Local Karaoke.");
    if (!context) context = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    if (context.sampleRate !== 44100) throw new Error("This browser could not create a 44.1 kHz audio context.");
    await context.resume();
    if (!moduleLoaded) {
      await context.audioWorklet.addModule(data.worklet);
      moduleLoaded = true;
    }
    if (generation !== startGeneration) return;
    if (context.state !== "running") throw new Error("Click the video to enable audio, then try again.");
    let source = sources.get(video);
    if (!source) {
      source = context.createMediaElementSource(video);
      source.connect(context.destination);
      sources.set(video, source);
    }
    const next = new AudioWorkletNode(context, "local-karaoke", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: "explicit", processorOptions: { delay: options.delay, realtime: true },
    });
    next.connect(context.destination);
    source.disconnect();
    source.connect(next);
    currentSource = source;
    node = next;
    node.onprocessorerror = () => {
      stop("Audio processor stopped; original audio restored. Reload before retrying.");
    };
    node.port.onmessage = ({ data: event }) => {
      if (event.epoch !== epoch || !active) return;
      if (event.type === "error") increaseHeadroom(event.message);
      else send(event);
    };
    active = true;
    const onPause = () => { if (active) { reset(false); report("Paused · buffer will restart on playback"); } };
    const onPlaying = () => { if (active) { reset(true); report(`Buffering ${options.delay} seconds…`); } };
    const onSeek = () => { if (active) { reset(false); report("Seeking · waiting for playback…"); } };
    const onRate = () => { if (active) { reset(!video.paused); report(`Playback changed · buffering ${options.delay} seconds…`); } };
    const onNavigation = () => { if (active) stop("Page changed. Enable Local Karaoke on the next video."); };
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onPause);
    video.addEventListener("waiting", onPause);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("seeking", onSeek);
    video.addEventListener("seeked", onRate);
    video.addEventListener("ratechange", onRate);
    document.addEventListener("yt-navigate-start", onNavigation);
    removeListeners = () => {
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onPause);
      video.removeEventListener("waiting", onPause);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("seeking", onSeek);
      video.removeEventListener("seeked", onRate);
      video.removeEventListener("ratechange", onRate);
      document.removeEventListener("yt-navigate-start", onNavigation);
    };
    reset(!video.paused);
    report(video.paused ? "Press play to start buffering" : `Buffering ${options.delay} seconds…`);
  }

  window.addEventListener("message", ({ source, data }) => {
    if (source !== window || data?.source !== "local-karaoke-extension") return;
    if (data.type === "configure") {
      if (channel && channel !== data.channel) return;
      channel = data.channel;
      start(data).catch(error => stop(error.message));
    } else if (data.channel === channel) {
      if (data.type === "stop") stop();
      else if (data.type === "overload" && active) increaseHeadroom(data.message);
      else if (data.type === "error" && active) stop(data.message + " Original audio restored.");
      else if (data.type === "result" && active && data.epoch === epoch) {
        node?.port.postMessage(data, [data.samples.buffer]);
      }
    }
  });
})();
