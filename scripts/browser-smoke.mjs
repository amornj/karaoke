// Local fixtures only. All player requests are fulfilled in memory.
import { chromium } from "@playwright/test";
import { cp, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const extension = path.resolve(".local/browser-test/build");
await cp(process.env.EXTENSION_SOURCE || "extension",extension,{recursive:true});
const manifest = JSON.parse(await readFile(path.join(extension,"manifest.json"),"utf8"));
manifest.host_permissions=["https://www.youtube.com/*"];
await writeFile(path.join(extension,"manifest.json"), JSON.stringify(manifest));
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
  const hostCount = () => worker.evaluate(async () => (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length);
  if (process.env.COMPARE_REFERENCE === "1") {
    const bench = await context.newPage();
    await bench.goto(`chrome-extension://${extensionId}/popup.html`);
    const audio = await readFile(process.env.REFERENCE_AUDIO || ".local/input.f32");
    const reference = await readFile(process.env.REFERENCE_BACKING || ".local/ref.f32");
    const actual = await bench.evaluate(async input => {
      const ort = await import("./ort.webgpu.min.mjs");
      const { separate } = await import("./spectral.js");
      ort.env.wasm.numThreads=1;
      ort.env.wasm.wasmPaths=chrome.runtime.getURL("/");
      const bundled=await fetch("model.json");
      const weights=bundled.ok?await (await import('./model-loader.js')).loadWeights():new Uint8Array(await (await fetch("vocals.onnx")).arrayBuffer());
      const session = await ort.InferenceSession.create(weights,{executionProviders:["webgpu"]});
      const result = await separate(ort,session,Float32Array.from(input));
      const silent = await separate(ort,session,new Float32Array(input.length));
      await session.release();
      return { samples:Array.from(result),silencePeak:Math.max(...silent.map(Math.abs)) };
    },Array.from(new Float32Array(audio.buffer,audio.byteOffset,audio.length/4)));
    const ref = new Float32Array(reference.buffer,reference.byteOffset,reference.length/4);
    assert.equal(actual.samples.length, ref.length);
    const mse = actual.samples.reduce((sum, x,i) => sum+(x-ref[i])**2,0)/actual.samples.length;
    console.log("WebGPU vs PyTorch RMS difference:",Math.sqrt(mse));
    assert.ok(Math.sqrt(mse) < 0.001);
    assert.ok(actual.samples.every(Number.isFinite));
    assert.ok(actual.silencePeak<1e-6,"Silence must not replay any preceding audio");
    await writeFile('.local/browser-test/numeric-parity.json',JSON.stringify({rmsError:Math.sqrt(mse),silencePeak:actual.silencePeak}));
    await bench.close();
  }
  const videoMode = process.env.VIDEO_TEST === "1";
  const media = await context.newPage();
  await media.route("https://www.youtube.com/**", route => route.abort());
  media.on("pageerror", error => console.log(error.message));


  media.on("pageerror", error => errors.push(error.message));
  media.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await media.route("https://www.youtube.com/demo*", route => route.fulfill({ contentType: "text/html",
    headers: { "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src 'self' https:; worker-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'" }, body: '<input id="file" type="file"><video id="media" controls style="width:800px"></video><script>document.querySelector("#file").onchange=e=>document.querySelector("#media").src=URL.createObjectURL(e.target.files[0])</script>' }));

  await media.goto("https://www.youtube.com/demo");
  const frames = 44100 * Math.max(65, Number(process.env.TEST_SECONDS || 12) + 15);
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
  await popup.addInitScript(() => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = args => args.currentWindow ? query({ url: "https://www.youtube.com/demo" }) : query(args);
  });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);

  try { await popup.getByText("Connected", { exact: true }).waitFor({ timeout: 20000 }); }
  catch (error) {
    console.log("Popup state:", await popup.locator("body").innerText());
    console.log("Page errors:", errors);
    throw error;
  }
  assert.equal(await popup.locator("#connection").innerText(), "Connected");
  assert.equal(await popup.locator("#delay,#delay-video").count(), 0);
  await popup.screenshot({ path: ".local/browser-test/popup.png", fullPage: true });
  await media.bringToFront();
  await popup.locator("#start").click();
  await media.bringToFront();
  let passed = false;
  for (let i=0; i<60; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const state = await popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
      return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    });
    console.log(state.text, state.inference);
    if (state.frames >= 30 && !globalThis.adjusted) {
      globalThis.adjusted = true;
      const updated = await Promise.race([new Promise((_,reject)=>setTimeout(()=>reject(Error("Pitch initialization stalled: "+JSON.stringify(errors))),6000)),popup.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
        return chrome.runtime.sendMessage({ type: "adjust", tabId: tab.id,
          options: { amount: 1, pitch: 2, formants: true, room: 5, chorus: 5, eq: [1,0,0,0,0,0,0,0] } });
      })]);
      assert.ok(updated.ok, JSON.stringify(updated));
    }
    if (state.frames >= Number(process.env.MIN_FRAMES || 200)) {
      const playback=await media.locator('#media').evaluate(el=>({time:el.currentTime,totalFrames:el.getVideoPlaybackQuality().totalVideoFrames,droppedFrames:el.getVideoPlaybackQuality().droppedVideoFrames,width:el.videoWidth,height:el.videoHeight}));
      await writeFile(process.env.TEST_RESULT || '.local/browser-test/latest-result.json',JSON.stringify({source:process.env.EXTENSION_SOURCE||'extension',video:videoMode,state,playback},null,2));
      assert.ok(state.inference > 0); assert.ok(state.missed < 3); passed = true; break;
    }
    if (!state.active && !state.text.includes("Preparing")) throw Error(state.text);
  }
  assert.ok(passed, "No WebGPU processing results");
  assert.equal(await hostCount(),1,"Processing must run in one offscreen GPU host");
  await media.locator("#subtitle-toggle").click({ timeout: 4000 });
  assert.equal(await media.locator("#subtitle-toggle").innerText(), "Subtitles on");
  const mediaTabId = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
    return tab.id;
  });
  const state = () => popup.evaluate(tabId => chrome.runtime.sendMessage({ type: "status", tabId }), mediaTabId);
  const waitForAudio = async (afterEpoch = -1, excludedEpoch = -1) => {
    await popup.waitForFunction(async ({ tabId, afterEpoch, excludedEpoch }) => {
      const result = await chrome.runtime.sendMessage({ type: "status", tabId });
      return result.enabled && result.active && result.epoch > afterEpoch && result.epoch !== excludedEpoch && result.frames >= 10 && result.inference > 0;
    }, { tabId: mediaTabId, afterEpoch, excludedEpoch }, { timeout: 25000 });
  };
  const initialFrame = await media.locator("iframe").elementHandle();
  await initialFrame.evaluate(element => { element.dataset.modelCheck = "warm"; });
  let before = await state();
  await media.evaluate(() => {
    document.dispatchEvent(new Event("yt-navigate-start"));
    history.pushState({}, "", "/demo?track=second");
    document.getElementById("media").pause();
  });
  await media.locator("#file").setInputFiles({ name: "second-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  await media.evaluate(() => document.dispatchEvent(new Event("yt-navigate-finish")));
  await waitForAudio(before.epoch);
  assert.equal(await initialFrame.evaluate(element => element.isConnected), true, "SPA navigation must reuse the warm model");
  assert.equal(await media.locator("iframe").count(), 1);
  console.log("Same-player track change continued automatically");

  before = await state();
  await media.evaluate(() => {
    const old = document.getElementById("media");
    old.pause();
    const replacement = document.createElement("video");
    replacement.id = "media";
    replacement.controls = true;
    replacement.style.width = "800px";
    replacement.src = old.src;
    old.replaceWith(replacement);
    replacement.play().catch(() => {});
    document.querySelector("#file").onchange = event => {
      replacement.src = URL.createObjectURL(event.target.files[0]);
    };
  });
  await waitForAudio(before.epoch);
  assert.equal(await initialFrame.evaluate(element => element.isConnected), true, "Replacing the player must keep the same model");
  assert.equal(await media.locator("iframe").count(), 1);
  console.log("Replaced media element continued automatically");

  const previousDocumentEpoch=(await state()).epoch;
  await media.goto("https://www.youtube.com/demo?track=reloaded");
  await media.locator("#file").setInputFiles({ name: "reload-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  await media.locator('iframe').waitFor({state:'attached',timeout:10000});
  // Status can briefly still belong to the document that just navigated away.
  // Its epoch has advanced through the prior two player changes; the new
  // content script starts a fresh epoch sequence.
  await waitForAudio(-1,previousDocumentEpoch);
  assert.equal(await hostCount(),1,"Navigation must not leak GPU hosts");
  assert.equal(await media.locator("iframe").getAttribute("data-model-check"), null);
  const current = await popup.evaluate(tabId => chrome.runtime.sendMessage({ type: "current", tabId }), mediaTabId);
  assert.equal(current.options.amount, 1);
  assert.equal(current.options.pitch, 2);
  console.log("Full document navigation resumed with the same tab settings");

  const other = await context.newPage();
  await other.route("https://www.youtube.com/**", route => route.fulfill({ contentType: "text/html", body: "<p>Another tab</p>" }));
  await other.goto("https://www.youtube.com/demo?other=1");
  const otherState = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo?other=1" });
    return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
  });
  assert.equal(otherState.enabled, false);
  await other.close();
  await media.bringToFront();
  console.log("Other tabs remain disabled");
  assert.equal(await media.locator("canvas[data-local-karaoke-video]").count(),0);
  console.log("Testing restore and controls");
  await media.locator("#media").evaluate(el=>el.pause());
  await media.locator("#media").evaluate(el=>{ el.play().catch(()=>{}); });
  assert.deepEqual(errors, []);
  await popup.evaluate(tabId => chrome.runtime.sendMessage({ type: "stop", tabId }), mediaTabId);
  await media.locator("iframe").waitFor({state:"detached",timeout:5000});
  assert.equal(await hostCount(),0,"Stop must release the GPU host and its workers");
  console.log("Restore and controls passed");
  await media.evaluate(() => {
    document.dispatchEvent(new Event("yt-navigate-start"));
    document.dispatchEvent(new Event("yt-navigate-finish"));
  });
  await media.reload();
  await media.locator("#file").setInputFiles({ name: "stopped-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  assert.equal((await state()).enabled, false);
  assert.equal(await media.locator("iframe").count(), 0);
  console.log("Explicit Stop survives the next navigation");
  await popup.locator("#start").waitFor({state:"visible"});
  await popup.waitForFunction(() => !document.querySelector("#start").disabled);
  await popup.locator("#start").click();
  await media.locator("iframe").waitFor({ state: "attached", timeout: 5000 });
  await popup.locator("#stop").click();
  await media.locator("iframe").waitFor({ state: "detached", timeout: 5000 });
  assert.equal((await state()).enabled, false);
  await popup.waitForFunction(async () => !(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length);
  await popup.waitForFunction(() => !document.querySelector("#start").disabled);
  await popup.locator("#start").click();
  await media.bringToFront();
  await popup.waitForFunction(async tabId => {
    const result = await chrome.runtime.sendMessage({type:"status", tabId});
    return result.active && result.frames >= 10 && result.inference > 0;
  }, mediaTabId, {timeout:15000});
  await popup.locator("#stop").click();
  await media.locator("iframe").waitFor({state:"detached",timeout:5000});
  assert.equal(await hostCount(),0,"Re-enabled GPU host must also close on Stop");
  console.log("Stop during startup and re-enable passed");
} finally { await context.close(); }
