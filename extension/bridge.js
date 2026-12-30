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
  let badge;

  const send = data => window.postMessage({ source: "local-karaoke-page", channel, ...data }, location.origin);
  function report(text) {
    send({ type: "status", active, text });
    if (!badge) {
      badge = document.createElement("div");
      badge.style.cssText = "position:fixed;left:20px;bottom:24px;z-index:2147483647;padding:12px 16px;background:#102c2a;color:#d7fff2;font:13px system-ui;border:1px solid #4bddb1;border-radius:12px;max-width:480px;box-shadow:0 4px 30px #0006;cursor:pointer";
      badge.title = "Click to restore original audio";
      badge.addEventListener("click", () => stop());
      document.documentElement.append(badge);
    }
    badge.textContent = "♪ Local Karaoke · " + text + (active ? " · click to stop" : "");
  }

  class DelayedVideo {
    constructor(media, delay) {
      this.media = media;
      this.delay = delay * 1000;
      this.frames = [];
      this.disposed = false;
      this.canvas = document.createElement("canvas");
      this.canvas.width = 640;
      this.canvas.height = Math.round(640 * (media.videoHeight || 360) / (media.videoWidth || 640));
      // Cap portrait videos too, keeping each captured frame below ~1 MB.
      if (this.canvas.height > 360) {
        this.canvas.width = Math.round(360 * this.canvas.width / this.canvas.height);
        this.canvas.height = 360;
      }
      this.canvas.style.cssText = "position:fixed;pointer-events:none;z-index:30;background:black;object-fit:contain";
      (document.fullscreenElement || document.documentElement).append(this.canvas);
      this.draw = this.canvas.getContext("2d", { alpha: false });
      this.draw.fillStyle = "#a7ddc7";
      this.draw.font = "16px system-ui";
      this.draw.fillText("Buffering local karaoke…", 25, this.canvas.height / 2);
      this.timer = setInterval(() => this.tick(), 100);
      this.onFullscreen = () => (document.fullscreenElement || document.documentElement).append(this.canvas);
      document.addEventListener("fullscreenchange", this.onFullscreen);
    }

    async tick() {
      if (this.disposed) return;
      const rect = this.media.getBoundingClientRect();
      Object.assign(this.canvas.style, { left: rect.left + "px", top: rect.top + "px",
        width: rect.width + "px", height: rect.height + "px" });
      const now = performance.now();
      let due;
      while (this.frames.length && this.frames[0].at <= now - this.delay) {
        if (due) due.image.close();
        due = this.frames.shift();
      }
      if (due) {
        this.draw.drawImage(due.image, 0, 0);
        due.image.close();
      }
      if (this.pending || this.media.paused || this.media.readyState < 2) return;
      this.pending = true;
      try {
        const image = await createImageBitmap(this.media, { resizeWidth: this.canvas.width,
          resizeHeight: this.canvas.height, resizeQuality: "low" });
        if (this.disposed) image.close();
        else {
          this.frames.push({ at: now, image });
          while (this.frames.length > Math.ceil(this.delay / 100) + 5) this.frames.shift().image.close();
        }
      } catch {
        if (!this.disposed) report("Video delay unavailable for this player; audio processing continues");
        this.dispose();
      } finally { this.pending = false; }
    }

    dispose() {
      this.disposed = true;
      clearInterval(this.timer);
      document.removeEventListener("fullscreenchange", this.onFullscreen);
      for (const frame of this.frames) frame.image.close();
      this.frames = [];
      this.canvas.remove();
    }
  }

  function reset(running) {
    epoch++;
    preview?.dispose();
    preview = undefined;
    node?.port.postMessage({ type: "reset", epoch, active: running, amount: options.amount });
    send({ type: "reset", epoch });
    if (running && options.delayVideo && video instanceof HTMLVideoElement) {
      preview = new DelayedVideo(video, options.delay);
    }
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
      delay: Math.max(6, Math.min(14, Number(data.options?.delay) || 8)),
      amount: Math.max(0, Math.min(1, Number(data.options?.amount ?? 1))),
      delayVideo: Boolean(data.options?.delayVideo),
    };
    const candidates = [...document.querySelectorAll("video,audio")].filter(el => el.readyState >= 1);
    video = candidates.find(el => !el.paused && el.getBoundingClientRect().width > 0) || candidates.find(el => !el.paused) || candidates[0];
    if (!video) throw new Error("Start a video first, then enable Local Karaoke.");
    if (!context) context = new AudioContext({ sampleRate: 44100, latencyHint: "playback" });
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
      channelCount: 2, channelCountMode: "explicit", processorOptions: { delay: options.delay },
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
      if (event.type === "error") stop(event.message + " Original audio restored.");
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
      else if (data.type === "error" && active) stop(data.message + " Original audio restored.");
      else if (data.type === "result" && active && data.epoch === epoch) {
        node?.port.postMessage(data, [data.samples.buffer]);
      }
    }
  });
})();
