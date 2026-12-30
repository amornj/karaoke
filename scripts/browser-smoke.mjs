// Requires a running local service. Uses only locally generated test noise.
import { chromium } from "@playwright/test";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const extension = path.resolve("extension");
const token = (await readFile(".local/token.txt", "utf8")).trim();
await mkdir(".local/browser-test", { recursive: true });
const context = await chromium.launchPersistentContext(path.resolve(`.local/browser-test/profile-${Date.now()}`), {
  channel: "chromium", headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
const errors = [];
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const videoMode = process.env.VIDEO_TEST === "1";
  const media = await context.newPage();
  media.on("pageerror", error => errors.push(error.message));
  media.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  if (process.env.STRICT_CSP === "1") {
    await media.route("**/demo", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(),
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:" } });
    });
  }
  await media.goto("http://127.0.0.1:8765/demo");
  const frames = 44100 * Math.max(45, Number(process.env.TEST_SECONDS || 12) + 15);
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(176400, 28);
  wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36);
  wav.writeUInt32LE(frames * 4, 40);
  let seed = 42;
  for (let i = 44; i < wav.length; i += 2) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    wav.writeInt16LE(Math.round(((seed / 4294967296) * 2 - 1) * 900), i);
  }
  await media.evaluate(() => {
    const media = document.getElementById("media");
    const player = document.createElement("div"); player.className = "html5-video-player";
    player.style.cssText = "position:relative;width:800px;max-width:100%";
    const container = document.createElement("div"); container.className = "html5-video-container";
    container.style.cssText = "position:relative";
    media.replaceWith(player); container.append(media); player.append(container);
    const controls = document.createElement("div");
    controls.style.cssText = "position:absolute;bottom:8px;right:8px;z-index:60;background:green;padding:12px";
    const button = document.createElement("button"); button.id = "subtitle-toggle"; button.textContent = "Subtitles";
    button.onclick = () => { button.textContent = button.textContent === "Subtitles" ? "Subtitles on" : "Subtitles"; };
    controls.append(button); player.append(controls);
    window.__streamTest = { chunks: 0, adjustments: [] };
    window.addEventListener("message", ({ data }) => {
      if (data?.source !== "local-karaoke-page") return;
      if (data.type === "chunk") window.__streamTest.chunks++;
      if (data.type === "status" && data.text.includes("adjusting")) window.__streamTest.adjustments.push(data.latency);
      if (data.type === "timing") window.__streamTest.lastTiming = data;
    });
  });
  await media.locator("#file").setInputFiles({ name: "test-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  if (videoMode) {
    let videoFile = await readFile(".local/browser-test/noise-video.webm").catch(() => null);
    if (!videoFile) {
      console.log("Recording a reusable 45-second local test-pattern/noise fixture…");
      const encoded = await media.evaluate(async () => {
      // A local test-pattern stream, with noise only. No song/video is fetched.
      const canvas = document.createElement("canvas");
      canvas.width = 320; canvas.height = 180;
      const draw = canvas.getContext("2d");
      let frame = 0;
      const timer = setInterval(() => {
        draw.fillStyle = frame++ % 20 < 10 ? "#d4e94e" : "#458edf";
        draw.fillRect(0, 0, 320, 180);
        draw.fillStyle = "black"; draw.font = "24px sans-serif";
        draw.fillText("LOCAL TEST " + frame, 30, 90);
      }, 1000 / 30);
      const audio = new AudioContext();
      const noise = audio.createBuffer(2, audio.sampleRate * 2, audio.sampleRate);
      for (let channel = 0; channel < 2; channel++) {
        const samples = noise.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - 0.5) * 0.02;
      }
      const source = audio.createBufferSource(); source.buffer = noise; source.loop = true;
      const destination = audio.createMediaStreamDestination();
      source.connect(destination); source.start();
      const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...destination.stream.getAudioTracks()]);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus", videoBitsPerSecond: 400000 });
      const chunks = [];
      recorder.ondataavailable = event => chunks.push(event.data);
      const finished = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start();
      await new Promise(resolve => setTimeout(resolve, 45000));
      recorder.stop(); await finished;
      clearInterval(timer); source.stop(); await audio.close();
      stream.getTracks().forEach(track => track.stop());
      const blob = new Blob(chunks, { type: "video/webm" });
      return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(",")[1]); reader.readAsDataURL(blob); });
      });
      videoFile = Buffer.from(encoded, "base64");
      await writeFile(".local/browser-test/noise-video.webm", videoFile);
    }
    await media.locator("#file").setInputFiles({ name: "test-pattern-noise.webm", mimeType: "video/webm", buffer: videoFile });
    await media.locator("#media").evaluate(element => element.play());
  }
  const popup = await context.newPage();
  popup.on("pageerror", error => errors.push(error.message));
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator("#token").fill(token);
  await popup.locator("#pair").click();
  try { await popup.locator("#dot.ready").waitFor({ timeout: 20000 }); }
  catch (error) {
    console.log("Popup state:", await popup.locator("body").innerText());
    console.log("Page errors:", errors);
    throw error;
  }
  assert.equal(await popup.locator("#pair").innerText(), "Connected");
  assert.equal(await popup.locator("#delay,#delay-video").count(), 0);
  await popup.screenshot({ path: ".local/browser-test/popup.png", fullPage: true });
  await media.bringToFront();
  const start = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "start", tabId: tab.id,
      options: { amount: 1 } });
  });
  assert.equal(start.ok, true, JSON.stringify(start));
  await media.waitForFunction(() => window.__streamTest.chunks > 0, { timeout: 10000 });
  assert.equal(await media.getByText("Buffering", { exact: false }).count(), 0);
  if (videoMode) {
    const first = await media.locator("[data-local-karaoke-video]").evaluate(canvas => {
      const pixel = canvas.getContext("2d").getImageData(0, 0, 1, 1).data;
      return { opacity: getComputedStyle(canvas).opacity, brightness: pixel[0] + pixel[1] + pixel[2] };
    });
    assert.equal(first.opacity, "1");
    assert.ok(first.brightness > 100, "Initial buffering must preserve the current picture");
  }
  await popup.waitForFunction(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    const state = await chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    return state.active && state.inference > 0;
  }, { timeout: 15000 });
  // Poll through multiple windows, including past the initial playback delay.
  for (let i = 0; i < Number(process.env.TEST_SECONDS || 12); i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const state = await popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
      return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    });
    assert.equal(state.active, true, JSON.stringify(state));
    if (i === 10) {
      console.log("Live stream state:", JSON.stringify(state));
      assert.ok(state.inference > 5, "Test must exercise actual GPU inference, not a silent-input shortcut");
    }
  }
  if (videoMode) {
    assert.equal(await media.locator("canvas").count(), 1);
    const pixel = await media.locator("canvas").evaluate(canvas => [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data]);
    assert.ok(pixel[0] + pixel[1] + pixel[2] > 100, "Delayed video must contain a captured test frame");
    await media.locator("#subtitle-toggle").click();
    assert.equal(await media.locator("#subtitle-toggle").innerText(), "Subtitles on");
    const before = await media.locator("canvas").getAttribute("data-presented-frames");
    console.log("Pre-video statistics:", JSON.stringify(await media.evaluate(() => window.__streamTest)));
    await new Promise(resolve => setTimeout(resolve, 2000));
    const after = await media.locator("canvas").getAttribute("data-presented-frames");
    const fps = (Number(after) - Number(before)) / 2;
    assert.ok(fps >= 24, `Video should track a 30 fps source; measured ${fps} fps`);
    console.log(`Measured delayed preview: ${fps} fps (30 fps input)`);
    await media.screenshot({ path: ".local/browser-test/delayed-video.png" });
    await media.locator("#media").evaluate(element => element.pause());
    await media.locator("#media").evaluate(element => element.play());
  } else await media.locator("#media").evaluate(element => { element.currentTime = 3; });
  await new Promise(resolve => setTimeout(resolve, 2000));
  const afterSeek = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
  });
  assert.equal(afterSeek.active, true, JSON.stringify(afterSeek));
  console.log("Final stream state:", JSON.stringify(afterSeek));
  console.log("Stream statistics:", JSON.stringify(await media.evaluate(() => window.__streamTest)));
  await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "stop", tabId: tab.id });
  });
  if (videoMode) await media.locator("[data-local-karaoke-video]").waitFor({ state: "detached" });
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(`Chromium extension smoke test passed: pairing, real GPU inference, continuous playback, ${videoMode ? "delayed video and pause/resume" : "seek"}, restore.`);
} finally { await context.close(); }
