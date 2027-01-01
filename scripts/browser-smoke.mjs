// Local fixtures only. All player requests are fulfilled in memory.
import { chromium } from "@playwright/test";
import { cp, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {simulateInference} from './fixture-inference.mjs';

const extension = path.resolve(".local/browser-test/build");
await cp(process.env.EXTENSION_SOURCE || "extension",extension,{recursive:true});
let fixtureHop=.1,progressFrames=10,warmFrames=30;
let minimumFrames=Number(process.env.MIN_FRAMES||200);
const inferencePath=path.join(extension,'inference.js');
await writeFile(inferencePath,simulateInference(await readFile(inferencePath,'utf8'),process.env.TEST_AI_DELAY_MS));
const manifest = JSON.parse(await readFile(path.join(extension,"manifest.json"),"utf8"));
manifest.host_permissions=["https://www.youtube.com/*"];
await writeFile(path.join(extension,"manifest.json"), JSON.stringify(manifest));
// Observe the processed fixture output, rather than accepting stale UI stats
// as proof of playback. These probes are confined to the isolated test build.
const contentPath=path.join(extension,'content.js');
await writeFile(contentPath,(await readFile(contentPath,'utf8')).replace(
  'context ??= new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });',
  `context ??= new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    globalThis.fixtureAudioContext=context;
    if(!globalThis.fixtureAudioMeter) {
      const destination=context.destination,meter=context.createAnalyser();
      meter.connect(destination);Object.defineProperty(context,'destination',{value:meter});
      globalThis.fixtureAudioMeter=meter;
    }`).replace('function report(text, stats = {}) {',
      `globalThis.fixtureProcessorError=()=>session.node.dispatchEvent(new Event('processorerror'));
  globalThis.fixturePlayback=()=>({epoch,processing,activation:configuration?.activation,
        current:session?.video===findPlayer(),video:session?.video.id});
  function report(text, stats = {}) {`));
const backgroundPath=path.join(extension,'background.js');
await writeFile(backgroundPath,(await readFile(backgroundPath,'utf8'))
  .replace('chrome.tabs.onUpdated.addListener((tabId, change, tab) => {',
    'chrome.tabs.onUpdated.addListener(globalThis.fixtureUpdateHandler=(tabId, change, tab) => {'));
await mkdir(".local/browser-test", { recursive: true });
const context = await chromium.launchPersistentContext(path.resolve(`.local/browser-test/profile-${Date.now()}`), {
  channel: "chromium", headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
const errors = [];
browserChecks: try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const hostCount = () => worker.evaluate(async () => (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length);
  if (process.env.COMPARE_REFERENCE === "1") {
    const bench = await context.newPage();
    await bench.goto(`chrome-extension://${extensionId}/popup.html`);
    const audio = await readFile(process.env.REFERENCE_AUDIO || ".local/input.f32");
    const reference = await readFile(process.env.REFERENCE_BACKING || ".local/ref.f32");
    const actual = await bench.evaluate(async ({input,block}) => {
      const ort = await import("./ort.webgpu.min.mjs");
      const spectral = await import("./spectral.js");
      const separate=block?spectral.createSpectral({frames:70,block}).separate:spectral.separate;
      ort.env.wasm.numThreads=1;
      ort.env.wasm.wasmPaths=chrome.runtime.getURL("/");
      const bundled=await fetch("model.json");
      const weights=bundled.ok?await (await import('./model-loader.js')).loadWeights():new Uint8Array(await (await fetch("vocals.onnx")).arrayBuffer());
      const session = await ort.InferenceSession.create(weights,{executionProviders:["webgpu"]});
      const result = await separate(ort,session,Float32Array.from(input));
      const silent = await separate(ort,session,new Float32Array(input.length));
      await session.release();
      return { samples:Array.from(result),silencePeak:Math.max(...silent.map(Math.abs)) };
    },{input:Array.from(new Float32Array(audio.buffer,audio.byteOffset,audio.length/4)),block:Number(process.env.REFERENCE_BLOCK||0)});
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
  const frames = 44100 * Math.max(180, Number(process.env.TEST_SECONDS || 20) + 15);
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
  for (let i=0; i<Math.max(60,minimumFrames*fixtureHop+40); i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const state = await popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
      return chrome.runtime.sendMessage({ type: "status", tabId: tab.id });
    });
    console.log(state.text, state.inference);
    if(state.hop) {
      fixtureHop=state.hop/1000;
      progressFrames=Math.ceil(1/fixtureHop);warmFrames=Math.ceil(3/fixtureHop);
      minimumFrames=Number(process.env.MIN_FRAMES||Math.ceil(Number(process.env.TEST_SECONDS||20)/fixtureHop));
    }
    if (state.frames >= warmFrames && !globalThis.adjusted) {
      globalThis.adjusted = true;
      const updated = await Promise.race([new Promise((_,reject)=>setTimeout(()=>reject(Error("Pitch initialization stalled: "+JSON.stringify(errors))),6000)),popup.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
        return chrome.runtime.sendMessage({ type: "adjust", tabId: tab.id,
          options: { amount: 1, pitch: 2, formants: true, room: 5, chorus: 5, eq: [1,0,0,0,0,0,0,0] } });
      })]);
      assert.ok(updated.ok, JSON.stringify(updated));
    }
    if (state.frames >= minimumFrames) {
      const playback=await media.locator('#media').evaluate(el=>({time:el.currentTime,totalFrames:el.getVideoPlaybackQuality().totalVideoFrames,droppedFrames:el.getVideoPlaybackQuality().droppedVideoFrames,width:el.videoWidth,height:el.videoHeight}));
      await writeFile(process.env.TEST_RESULT || '.local/browser-test/latest-result.json',JSON.stringify({source:process.env.EXTENSION_SOURCE||'extension',video:videoMode,state,playback},null,2));
      assert.ok(state.inference > 0); assert.ok(state.missed < 3); passed = true; break;
    }
    if (!state.active && !state.text.includes("Preparing")) throw Error(state.text);
  }
  assert.ok(passed, "No WebGPU processing results");
  if(Number(process.env.TEST_AI_DELAY_MS)>=120)assert.equal((JSON.parse(await readFile(process.env.TEST_RESULT||'.local/browser-test/latest-result.json'))).state.hop,500,'A slow processor must choose the efficient profile');
  if(process.env.ASSERT_FAST_PROFILE==='1')assert.equal((JSON.parse(await readFile(process.env.TEST_RESULT||'.local/browser-test/latest-result.json'))).state.hop,100,'Fast hardware must retain the low-latency profile');
  if(process.env.PROFILE_ONLY==='1')break browserChecks;
  assert.equal(await hostCount(),1,"Processing must run in one offscreen GPU host");
  await media.locator("#subtitle-toggle").click({ timeout: 4000 });
  assert.equal(await media.locator("#subtitle-toggle").innerText(), "Subtitles on");
  const mediaTabId = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/demo" });
    return tab.id;
  });
  const state = () => popup.evaluate(tabId => chrome.runtime.sendMessage({ type: "status", tabId }), mediaTabId);
  const audioProbe = action => worker.evaluate(async({tabId,action})=>{
    const [injected]=await chrome.scripting.executeScript({target:{tabId},args:[action],func:async action=>{
      const context=globalThis.fixtureAudioContext,meter=globalThis.fixtureAudioMeter;
      if(action==='suspend')await context.suspend();
      const samples=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(samples);
      return {state:context.state,rms:Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length)};
    }});
    return injected.result;
  },{tabId:mediaTabId,action});
  const waitForSound = async() => {
    const end=Date.now()+12000;
    while(Date.now()<end) {
      const probe=await audioProbe('read');
      if(probe.state==='running'&&probe.rms>1e-5)return;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw Error('The local fixture must produce processed audio, not silence');
  };
  const waitForAudio = async (afterEpoch = -1, documentId = null) => {
    await popup.waitForFunction(async ({ tabId, afterEpoch, documentId }) => {
      const result = await chrome.runtime.sendMessage({ type: "status", tabId });
      const progressFrames=Math.ceil(1000/(result.hop||100));
      const [injected]=await chrome.scripting.executeScript({target:{tabId},func:()=>globalThis.fixturePlayback?.()});
      const live=injected.result;
      return result.enabled && result.active && live?.processing && live.current &&
        result.epoch === live.epoch && result.activation === live.activation && result.epoch > afterEpoch &&
        result.documentId === injected.documentId && (!documentId || result.documentId === documentId) &&
        result.frames >= progressFrames && result.inference > 0;
    }, { tabId: mediaTabId, afterEpoch, documentId }, { timeout: 25000, polling:100 });
  };
  let initialFrame = await media.locator("iframe").elementHandle();
  await initialFrame.evaluate(element => { element.dataset.modelCheck = "warm"; });
  await worker.evaluate(tabId=>{
    globalThis.fixtureTabUpdates=[];
    chrome.tabs.onUpdated.addListener((id,change)=>{if(id===tabId)globalThis.fixtureTabUpdates.push(change);});
  },mediaTabId);
  await media.route('https://www.youtube.com/ad-fixture*',async route=>{
    await new Promise(resolve=>setTimeout(resolve,500));
    await route.fulfill({contentType:'text/html',body:'<title>Local ad-frame fixture</title><p>Local frame only</p>'});
  });
  const beforeFrameLoad=await state();
  await media.evaluate(()=>{
    const frame=document.createElement('iframe');frame.id='ad-fixture';
    frame.src='/ad-fixture';document.body.append(frame);
  });
  await media.locator('#ad-fixture').evaluate(frame=>new Promise(resolve=>{
    if(frame.contentDocument?.readyState==='complete')resolve();else frame.addEventListener('load',resolve,{once:true});
  }));
  console.log('Subframe loading events:',JSON.stringify(await worker.evaluate(()=>globalThis.fixtureTabUpdates)));
  await popup.waitForFunction(async({tabId,frames,epoch,progressFrames})=>{
    const result=await chrome.runtime.sendMessage({type:'status',tabId});
    return result.active&&result.epoch===epoch&&result.frames>=frames+progressFrames;
  },{tabId:mediaTabId,frames:beforeFrameLoad.frames,epoch:beforeFrameLoad.epoch,progressFrames},{timeout:12000});
  assert.equal(await hostCount(),1,'Loading an ad subframe must keep the current GPU worker alive');
  await media.locator('#ad-fixture').evaluate(frame=>frame.remove());
  console.log('Subframe loading preserves continuous AI playback');
  await waitForSound();
  const beforeCancelledLoad=await state();
  // Replay the extension's actual Chrome-event handler with a loading/complete
  // notification whose top-level document is unchanged. This is a simulated
  // lifecycle notification, not proof that a particular live ad emits it.
  await worker.evaluate(async tabId=>{
    const tab=await chrome.tabs.get(tabId);
    globalThis.fixtureUpdateHandler(tabId,{status:'loading'},tab);
    await new Promise(resolve=>setTimeout(resolve,300));
    globalThis.fixtureUpdateHandler(tabId,{status:'complete'},tab);
  },mediaTabId);
  await new Promise(resolve=>setTimeout(resolve,1500));
  await popup.waitForFunction(async({tabId,frames,epoch,progressFrames})=>{
    const result=await chrome.runtime.sendMessage({type:'status',tabId});
    return result.active&&result.epoch===epoch&&result.frames>=frames+progressFrames*2;
  },{tabId:mediaTabId,frames:beforeCancelledLoad.frames,epoch:beforeCancelledLoad.epoch,progressFrames},{timeout:12000});
  await waitForSound();
  assert.equal(await initialFrame.evaluate(frame=>frame.isConnected),true,'An aborted load must preserve the warm model');
  console.log('Same-document loading notification preserves the model and audio');
  await audioProbe('suspend');
  await waitForSound();
  console.log('Suspended audio context recovers automatically');
  const beforeSeek=await state();
  await media.locator('#media').evaluate(video=>{
    // Some player transitions end at seeked/canplay without a fresh playing
    // event. Keep the actual browser seek, suppress only the redundant event.
    video.addEventListener('playing',event=>event.stopImmediatePropagation(),{capture:true,once:true});
    video.currentTime+=2;
  });
  await waitForAudio(beforeSeek.epoch);
  await waitForSound();
  console.log('Seek completion resumes AI without a playing event');
  const beforeControlledSeek=await state();
  await media.locator('#media').evaluate(video=>{
    // Hold the seeking flag until seeked, as during an unbuffered transition.
    // The local blob often completes too quickly to expose that ordering.
    Object.defineProperty(video,'seeking',{value:true,configurable:true});
    video.dispatchEvent(new Event('seeking'));
    delete video.seeking;
    video.dispatchEvent(new Event('seeked'));
  });
  await waitForAudio(beforeControlledSeek.epoch);
  await waitForSound();
  console.log('Controlled seeking/seeked sequence recovers without playing');
  for(let cycle=0;cycle<3;cycle++) {
    const startEpoch=(await state()).epoch;
    await media.evaluate(()=>{
      const main=document.getElementById('media');main.pause();
      globalThis.fixtureMainVideo=main;
      const ad=document.createElement('video');ad.id='ad-media';ad.style.width='800px';ad.controls=true;ad.src=main.src;
      main.replaceWith(ad);ad.play().catch(()=>{});
    });
    await waitForAudio(startEpoch);
    await waitForSound();
    const adEpoch=(await state()).epoch;
    await media.evaluate(()=>{
      const ad=document.getElementById('ad-media');ad.pause();
      const main=globalThis.fixtureMainVideo;ad.replaceWith(main);main.play().catch(()=>{});
    });
    await waitForAudio(adEpoch);
    await waitForSound();
    assert.equal(await initialFrame.evaluate(frame=>frame.isConnected),true);
    assert.equal(await hostCount(),1);
  }
  console.log('Three main/ad/main player cycles retain audible AI output');
  const beforeWorkerLoss=await state();
  const lostWorker=await worker.evaluate(tabId=>chrome.runtime.sendMessage({target:'gpu-host',type:'release',tabId}),mediaTabId);
  console.log('Terminated test worker:',JSON.stringify({lostWorker,beforeWorkerLoss}));
  // Kill the test worker without notifying the page, as with a lost renderer.
  // The audio-clock watchdog must notice and create a fresh worker by itself.
  await media.waitForFunction(()=>!document.querySelector('iframe[data-model-check="warm"]'),null,{timeout:20000});
  await popup.waitForFunction(async({tabId,epoch,progressFrames})=>{
    const result=await chrome.runtime.sendMessage({type:'status',tabId});
    return result.enabled&&result.active&&result.epoch>epoch&&result.frames>=progressFrames&&result.inference>0;
  },{tabId:mediaTabId,epoch:beforeWorkerLoss.epoch,progressFrames},{timeout:30000});
  await waitForAudio(beforeWorkerLoss.epoch);
  await waitForSound();
  assert.equal(await initialFrame.evaluate(frame=>frame.isConnected),false,'A dead worker must be replaced');
  initialFrame=await media.locator('iframe').elementHandle();
  await initialFrame.evaluate(frame=>{frame.dataset.modelCheck='warm';});
  console.log('Unannounced worker loss reconnects automatically with audible AI output');
  const beforePause=await state();
  await media.locator('#media').evaluate(video=>video.pause());
  const pausedTime=await media.locator('#media').evaluate(video=>video.currentTime);
  await new Promise(resolve=>setTimeout(resolve,2200));
  assert.equal(await media.locator('#media').evaluate(video=>video.paused),true,'Recovery must respect a user pause');
  assert.ok(Math.abs(await media.locator('#media').evaluate(video=>video.currentTime)-pausedTime)<.05);
  await media.locator('#media').evaluate(video=>video.play());
  await waitForAudio(beforePause.epoch);
  await waitForSound();
  console.log('Explicit pause stays paused until playback is resumed');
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

  await media.goto("https://www.youtube.com/demo?track=reloaded");
  const reloadedDocumentId=await worker.evaluate(async tabId=>{
    const [injected]=await chrome.scripting.executeScript({target:{tabId},func:()=>true});
    return injected.documentId;
  },mediaTabId);
  await media.locator("#file").setInputFiles({ name: "reload-noise.wav", mimeType: "audio/wav", buffer: wav });
  await media.locator("#media").evaluate(element => element.play());
  await media.locator('iframe').waitFor({state:'attached',timeout:10000});
  // Read fresh status for this document, not the previous page's cached stats.
  await waitForAudio(-1,reloadedDocumentId);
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
  await popup.waitForFunction(async ({tabId,progressFrames}) => {
    const result = await chrome.runtime.sendMessage({type:"status", tabId});
    return result.active && result.frames >= progressFrames && result.inference > 0;
  }, {tabId:mediaTabId,progressFrames}, {timeout:15000});
  await popup.locator("#stop").click();
  await media.locator("iframe").waitFor({state:"detached",timeout:5000});
  assert.equal(await hostCount(),0,"Re-enabled GPU host must also close on Stop");
  console.log("Stop during startup and re-enable passed");
  await popup.waitForFunction(()=>!document.querySelector('#start').disabled);
  await popup.locator('#start').click();
  await waitForAudio();
  const beforeFinalAd=(await state()).epoch;
  await media.evaluate(()=>{
    const main=document.getElementById('media');main.pause();globalThis.fixtureMainVideo=main;
    const ad=document.createElement('video');ad.id='ad-media';ad.style.width='800px';ad.src=main.src;
    main.replaceWith(ad);ad.play().catch(()=>{});
  });
  await waitForAudio(beforeFinalAd);
  await waitForSound();
  await worker.evaluate(tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>globalThis.fixtureProcessorError()}),mediaTabId);
  await popup.waitForFunction(async tabId=>{
    const result=await chrome.runtime.sendMessage({type:'status',tabId});
    return result.enabled&&!result.active&&/Reconnecting|Preparing/.test(result.text);
  },mediaTabId,{timeout:20000});
  await popup.locator('#stop').click();
  await media.locator('iframe').waitFor({state:'detached',timeout:5000});
  await waitForSound();
  await media.evaluate(()=>{
    const ad=document.getElementById('ad-media');ad.pause();
    const main=globalThis.fixtureMainVideo;ad.replaceWith(main);main.play().catch(()=>{});
  });
  await waitForSound();
  await new Promise(resolve=>setTimeout(resolve,1500));
  assert.equal((await state()).enabled,false);
  assert.equal(await hostCount(),0);
  assert.equal(await media.locator('iframe').count(),0);
  console.log('Stop during automatic recovery restores both the ad and returning main player');
} finally { await context.close(); }
