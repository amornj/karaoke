// Requires a running local service. Uses only locally generated test noise.
import { chromium } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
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
  const frames = 44100 * 45;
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
  await media.locator("#file").setInputFiles({ name: "test-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  if (videoMode) {
    await media.evaluate(() => {
      // A local test-pattern stream, with noise only. No song/video is fetched.
      const canvas = document.createElement("canvas");
      canvas.width = 320; canvas.height = 180;
      const draw = canvas.getContext("2d");
      let frame = 0;
      setInterval(() => {
        draw.fillStyle = frame++ % 20 < 10 ? "#d4e94e" : "#458edf";
        draw.fillRect(0, 0, 320, 180);
        draw.fillStyle = "black"; draw.font = "24px sans-serif";
        draw.fillText("LOCAL TEST " + frame, 30, 90);
      }, 100);
      const audio = new AudioContext();
      const noise = audio.createBuffer(2, audio.sampleRate * 2, audio.sampleRate);
      for (let channel = 0; channel < 2; channel++) {
        const samples = noise.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - 0.5) * 0.02;
      }
      const source = audio.createBufferSource(); source.buffer = noise; source.loop = true;
      const destination = audio.createMediaStreamDestination();
      source.connect(destination); source.start();
      const video = document.getElementById("media");
      video.pause(); video.removeAttribute("src");
      video.srcObject = new MediaStream([...canvas.captureStream(10).getVideoTracks(), ...destination.stream.getAudioTracks()]);
      window.__testAudio = audio;
      return video.play();
    });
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
  await popup.screenshot({ path: ".local/browser-test/popup.png" });
  const start = await popup.evaluate(async delayVideo => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "start", tabId: tab.id,
      options: { delay: 6, amount: 1, delayVideo } });
  }, videoMode);
  assert.equal(start.ok, true, JSON.stringify(start));
  await media.waitForFunction(() => document.documentElement.innerText.includes("Local Karaoke · Buffering"), { timeout: 10000 });
  await popup.waitForFunction(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    const state = await chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    return state.active && state.inference > 0;
  }, { timeout: 15000 });
  // Poll through multiple windows, including past the initial playback delay.
  for (let i = 0; i < 12; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const state = await popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
      return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    });
    assert.equal(state.active, true, JSON.stringify(state));
  }
  if (videoMode) {
    assert.equal(await media.locator("canvas").count(), 1);
    const pixel = await media.locator("canvas").evaluate(canvas => [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data]);
    assert.ok(pixel[0] + pixel[1] + pixel[2] > 100, "Delayed video must contain a captured test frame");
    await media.screenshot({ path: ".local/browser-test/delayed-video.png" });
    await media.locator("#media").evaluate(element => element.pause());
    await media.locator("#media").evaluate(element => element.play());
  } else await media.locator("#media").evaluate(element => { element.currentTime = 3; });
  await new Promise(resolve => setTimeout(resolve, 7500));
  const afterSeek = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
  });
  assert.equal(afterSeek.active, true, JSON.stringify(afterSeek));
  await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:8765/demo" });
    return chrome.runtime.sendMessage({ type: "stop", tabId: tab.id });
  });
  await media.waitForFunction(() => document.documentElement.innerText.includes("Original audio restored"));
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(`Chromium extension smoke test passed: pairing, real GPU inference, continuous playback, ${videoMode ? "delayed video and pause/resume" : "seek"}, restore.`);
} finally { await context.close(); }
