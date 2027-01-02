// Real Chrome tabCapture and real WebGPU AI, with original local audio only.
// The server pages are player-pattern fixtures, not the named live services.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { simulateInference } from './fixture-inference.mjs';

const folder = path.resolve('.local/unvocal/test');
await mkdir(folder, { recursive: true });
execFileSync(process.execPath, ['scripts/build-unvocal.mjs'], { stdio: 'inherit' });
const build = path.resolve('.local/unvocal/build');
// Test-only access to the live capture graph. Never present in the preview ZIP.
await writeFile(path.join(build, 'offscreen.js'), (await readFile(path.join(build, 'offscreen.js'), 'utf8'))
  .replace('entry.source = context.createMediaStreamSource(stream);', `const fixtureSink=context.createGain();fixtureSink.gain.value=0;fixtureSink.connect(context.destination);
    Object.defineProperty(context,'destination',{value:fixtureSink,configurable:true});
    entry.source = context.createMediaStreamSource(stream);`) +
  '\nglobalThis.fixtureEntry=()=>current;\nimport "./fixture-probe.js";\n');
await cp('experiments/unvocal/test-probe.js', path.join(build, 'fixture-probe.js'));
await writeFile(path.join(build, 'fixture-recorder.js'), `class Recorder extends AudioWorkletProcessor {
 constructor(){super();this.samples=new Float32Array(8192);this.position=0;this.at=0;}
 process(inputs,outputs){const channels=inputs[0];if(!channels.length)return true;
  for(let i=0;i<channels[0].length;i++){if(!this.position)this.at=currentFrame+i;
   this.samples[2*this.position]=channels[0][i];this.samples[2*this.position+1]=(channels[1]||channels[0])[i];
   if(++this.position===4096){const samples=this.samples;this.port.postMessage({at:this.at,samples},[samples.buffer]);this.samples=new Float32Array(8192);this.position=0;}}
  for(const channel of outputs[0])channel.fill(0);return true;
 }}registerProcessor('fixture-recorder',Recorder);`);
const manifest = JSON.parse(await readFile(path.join(build, 'manifest.json'), 'utf8'));
const gestureOnly = process.env.UNVOCAL_GESTURE_ONLY === '1';
if (gestureOnly) manifest.commands = { _execute_action: { suggested_key: { default: 'Ctrl+Shift+Y' } } };
else manifest.host_permissions = ['http://127.0.0.1/*', 'http://localhost/*'];
await writeFile(path.join(build, 'manifest.json'), JSON.stringify(manifest));
await writeFile(path.join(build, 'inference.js'), simulateInference(await readFile(path.join(build, 'inference.js'), 'utf8'), process.env.TEST_AI_DELAY_MS));

function waveData(buffer) {
  let format, samples;
  for (let p = 12; p + 8 <= buffer.length;) {
    const size = buffer.readUInt32LE(p + 4), name = buffer.toString('ascii', p, p + 4);
    if (name === 'fmt ') format = { channels: buffer.readUInt16LE(p + 10), rate: buffer.readUInt32LE(p + 12), bits: buffer.readUInt16LE(p + 22) };
    if (name === 'data') samples = buffer.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size % 2);
  }
  assert.equal(format.bits, 16); assert.equal(format.channels, 2);
  return { ...format, samples };
}
const music = waveData(await readFile('tests/fixtures/instrumental.wav'));
const voice = waveData(await readFile('tests/fixtures/speech.wav'));
assert.equal(music.rate, voice.rate);
const count = Math.min(music.samples.length, voice.samples.length) / 2;
const rms16 = samples => { let sum = 0; for (let i = 0; i < count; i++) sum += (samples.readInt16LE(i * 2) / 32768) ** 2; return Math.sqrt(sum / count); };
const musicGain = .12 / rms16(music.samples), voiceGain = .08 / rms16(voice.samples);
const audio = Buffer.alloc(44 + count * 2);
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(2, 22);
audio.writeUInt32LE(music.rate, 24); audio.writeUInt32LE(music.rate * 4, 28);
audio.writeUInt16LE(4, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(count * 2, 40);
for (let i = 0; i < count; i++) audio.writeInt16LE(Math.max(-32768, Math.min(32767,
  Math.round(music.samples.readInt16LE(i * 2) * musicGain + voice.samples.readInt16LE(i * 2) * voiceGain))), 44 + i * 2);
await writeFile(path.join(folder, 'original-mixture.wav'), audio);

let base, otherBase;
function sendAudio(req, res) {
  const match = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
  const start = match ? Number(match[1]) : 0, end = match?.[2] ? Number(match[2]) : audio.length - 1;
  res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Accept-Ranges', 'bytes');
  if (match) { res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${audio.length}`); }
  res.end(audio.subarray(start, end + 1));
}
const handler = (req, res) => {
  if (req.url.startsWith('/audio')) return sendAudio(req, res);
  const mode = new URL(req.url, 'http://fixture').searchParams.get('mode') || 'audio';
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src 'self' ${otherBase} blob:; frame-src ${otherBase}; connect-src 'self'; object-src 'none'`);
  res.end(`<!doctype html><title>Unvocal original audio fixture · ${mode}</title><style>body{font:20px system-ui;padding:40px;background:#101713;color:#c4f176}button{font:inherit;padding:14px}</style><h1>Local original test audio</h1><p>Player pattern: ${mode}. No external music is loaded.</p><button id="play">Play original fixture</button><div id="player"></div><script>
globalThis.fixtureMode=${JSON.stringify(mode)};
async function start(){
 if(fixtureMode==='iframe'){document.getElementById('player').innerHTML='<iframe allow="autoplay" src="${otherBase}/?mode=frame"></iframe>';return;}
 if(fixtureMode==='webaudio'){
  const context=globalThis.fixtureContext=new AudioContext({sampleRate:48000});
  const buffer=await context.decodeAudioData(await(await fetch('/audio')).arrayBuffer());
  const source=globalThis.fixtureSource=context.createBufferSource();source.buffer=buffer;source.loop=true;source.connect(context.destination);await context.resume();source.start();return;
 }
 const audio=globalThis.fixtureAudio=document.createElement('audio');audio.controls=true;audio.loop=true;
 audio.src=fixtureMode==='cross-origin'?'${otherBase}/audio':'/audio';document.getElementById('player').append(audio);await audio.play();
}
document.getElementById('play').onclick=start;
if(fixtureMode==='frame')start();
</script>`);
};
const server = createServer(handler), secondServer = createServer(handler);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
base = `http://127.0.0.1:${server.address().port}`;
await new Promise(resolve => secondServer.listen(0, '127.0.0.1', resolve));
otherBase = `http://127.0.0.1:${secondServer.address().port}`;

async function launch(label, allowlist) {
  return chromium.launchPersistentContext(path.join(folder, label + '-' + Date.now()), { channel: 'chromium', headless: false,
    ignoreDefaultArgs: ['--mute-audio', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`, '--autoplay-policy=no-user-gesture-required',
      ...(allowlist ? ['--allowlisted-extension-id=' + allowlist] : [])] });
}
let context, result = { fixture: 'Original generated instrumental and speech. No external music fetched.', cases: [] };
async function until(action, test, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await action();
    if (test(value)) return value;
    if (value?.text?.startsWith('AI stopped')) throw Error(label + ': ' + value.text);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error(label + ' timed out: ' + JSON.stringify(value));
}
testRun: try {
  console.log('Launching discovery browser');
  context = await launch('discover');
  let worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;
  console.log('Discovered extension', extensionId);
  await context.close();
  console.log('Launching capture browser');
  context = await launch('capture', gestureOnly ? undefined : extensionId);
  worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  console.log('Capture worker ready');
  const media = await context.newPage();
  await media.goto(base + '/?mode=audio');
  console.log('Original local fixture loaded, awaiting capture');
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  const popup = await context.newPage();
  await popup.addInitScript(tabId => { const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async args => args.currentWindow ? [await chrome.tabs.get(tabId)] : query(args); }, tabId);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  console.log('Popup opened');
  await popup.getByText('Connected', { exact: true }).waitFor();
  console.log('Popup GPU connected');
  const status = () => Promise.race([worker.evaluate(async () => (await chrome.storage.session.get('unvocal-session'))['unvocal-session']),
    new Promise((_, reject) => setTimeout(() => reject(Error('Status IPC timed out')), 8000))]);
  await media.bringToFront();
  if (gestureOnly) {
    await popup.locator('#start').click();
    const denied = await until(() => popup.locator('#status').innerText(), x => /Open a music website|not been invoked|activeTab/.test(x), 'Reject uninvoked tab', 10000);
    assert.ok(!(await status())?.enabled);
    assert.ok((await worker.evaluate(() => chrome.tabCapture.getCapturedTabs())).every(tab => tab.status !== 'active'));
    result.withoutInvocation = { captured: false, message: denied };
    await popup.close(); await media.bringToFront();
    console.log('WAITING FOR NATIVE TOOLBAR INVOCATION · press Ctrl+Shift+Y in the isolated original-audio fixture, then Remove vocals in this tab');
    if (process.env.UNVOCAL_AUTO_GESTURE === '1') {
      const opened = context.waitForEvent('page', { timeout: 10000 });
      await media.keyboard.press('Control+Shift+Y');
      const actionPopup = await opened;
      await actionPopup.waitForURL(`chrome-extension://${extensionId}/popup.html`);
      await actionPopup.getByText('Connected', { exact: true }).waitFor();
      await actionPopup.locator('#start').click();
    }
    await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.some(tab => tab.status === 'active'), 'Native toolbar invocation', 180000);
    await media.locator('#play').click();
    const live = await until(status, x => x?.frames >= Math.ceil(3000 / x.hop) && x.inputRms > .01 && x.outputRms > .005, 'Actual user-invoked capture');
    result.nativeInvocation = { passed: true, hostPermissions: manifest.host_permissions || [], inputRms: live.inputRms, outputRms: live.outputRms, latency: live.latency, hop: live.hop, missed: live.missed, frames: live.frames };
    await media.evaluate(() => fixtureAudio.pause());
    const control = await context.newPage();
    await control.addInitScript(tabId => { chrome.tabs.query = async () => [await chrome.tabs.get(tabId)]; }, tabId);
    await control.goto(`chrome-extension://${extensionId}/popup.html`); await control.locator('#stop').click();
    await until(status, x => !x.enabled, 'Stop native capture');
    result.pass = true; result.chrome = context.browser().version();
    console.log('PASS real toolbar invocation without host permissions', JSON.stringify(result.nativeInvocation));
    break testRun;
  }
  const started = Date.now(); await popup.locator('#start').click();
  console.log('Start button clicked');
  await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.some(item => item.status === 'active'), 'Capture activation', 15000);
  await media.locator('#play').click();
  console.log('Original local fixture playing inside the captured tab');
  let state = await until(status, x => x?.frames >= 30 && x?.inputRms > .01 && x?.outputRms > .005, 'Initial tab capture');
  result.startupMs = Date.now() - started;
  result.initial = state;
  console.log('CAPTURE READY', JSON.stringify(state));
  assert.equal((await worker.evaluate(() => chrome.tabCapture.getCapturedTabs())).length, 1);
  await media.evaluate(() => { fixtureAudio.currentTime = 0; });
  await new Promise(resolve => setTimeout(resolve, 3000));
  async function record(prefix, seconds) {
    const recording = await worker.evaluate(() => chrome.runtime.sendMessage({ target: 'unvocal-fixture', type: 'record-start' }));
    assert.equal(recording.started, true, JSON.stringify(recording));
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    const recorded = await worker.evaluate(() => chrome.runtime.sendMessage({ target: 'unvocal-fixture', type: 'record-stop' }));
    for (const [name, chunks] of Object.entries(recorded)) {
      assert.ok(chunks.length > seconds * 8, 'Capture actual processed samples');
      const samples = Float32Array.from(chunks.flatMap(chunk => chunk.samples));
      await writeFile(path.join(folder, prefix + name + '.f32'), Buffer.from(samples.buffer));
      recording[name] = { firstFrame: chunks[0].at, frames: samples.length / 2 };
    }
    return recording;
  }
  // Measure the effect-chain delay independently with the original mix first.
  const setAmount = amount => popup.locator('#amount').evaluate((element, value) => { element.value=value; element.oninput(); }, amount);
  await setAmount(0); await new Promise(resolve => setTimeout(resolve, 1000));
  const calibration = await record('calibration-', 3);
  await setAmount(100); await new Promise(resolve => setTimeout(resolve, 1000));
  const recording = await record('', 8);
  await writeFile(path.join(folder, 'capture.json'), JSON.stringify({ calibration, processed: recording }, null, 2));
  result.capture = { calibration, processed: recording };

  for (const mode of ['cross-origin', 'iframe', 'webaudio']) {
    const before = await status();
    await media.goto(base + '/?mode=' + mode); await media.locator('#play').click();
    state = await until(status, x => x?.frames >= before.frames + Math.ceil(5000 / before.hop) && x?.inputRms > .01 && x?.outputRms > .005,
      'Player pattern ' + mode, 25000);
    assert.equal(state.id, before.id, 'Navigation must keep one capture and model');
    assert.ok(state.missed - before.missed < 3);
    assert.equal(state.underrunSamples - before.underrunSamples, 0);
    assert.equal(state.thinSamples - before.thinSamples, 0);
    result.cases.push({ mode, additionalLate: state.missed - before.missed, inputRms: state.inputRms, outputRms: state.outputRms, frames: state.frames });
    console.log('PASS', mode, JSON.stringify(result.cases.at(-1)));
  }
  const before = await status();
  const cover = await context.newPage(); await cover.goto(base + '/?mode=cover'); await cover.bringToFront();
  await until(() => worker.evaluate(tabId => chrome.tabs.get(tabId).then(tab => tab.active), tabId), x => x === false, 'Unselected captured tab', 5000);
  await new Promise(resolve => setTimeout(resolve, 15000));
  state = await status();
  assert.ok(state.frames > before.frames + 10);
  assert.equal(state.underrunSamples - before.underrunSamples, 0);
  result.background = { seconds: 15, tabActive: await worker.evaluate(tabId => chrome.tabs.get(tabId).then(tab => tab.active), tabId), additionalLate: state.missed - before.missed, additionalUnderrunSamples: state.underrunSamples - before.underrunSamples, visibility: await media.evaluate(() => document.visibilityState) };
  console.log('PASS background', JSON.stringify(result.background));
  await media.bringToFront();

  // Reuse the same original fixture for pause, seek and media replacement.
  await media.goto(base + '/?mode=audio'); await media.locator('#play').click();
  await new Promise(resolve => setTimeout(resolve, 3000));
  await media.evaluate(() => fixtureAudio.pause());
  await new Promise(resolve => setTimeout(resolve, 2500));
  assert.equal((await status()).id, before.id);
  await media.evaluate(async () => { fixtureAudio.currentTime = 8; await fixtureAudio.play(); });
  state = await until(status, x => x?.inputRms > .01 && x?.outputRms > .005, 'Resume after seek', 10000);
  result.pauseSeek = { enabled: state.enabled, sameSession: state.id === before.id };
  await media.evaluate(async () => { const old = fixtureAudio; const next = document.createElement('audio'); next.src='/audio?replacement'; next.loop=true; old.pause(); old.replaceWith(next); globalThis.fixtureAudio=next; await next.play(); });
  await new Promise(resolve => setTimeout(resolve, 3000));
  state = await status(); assert.ok(state.inputRms > .01 && state.outputRms > .005);
  result.replacement = { enabled: state.enabled, sameSession: state.id === before.id };

  // Starting on a different tab must release the old tab before capturing it.
  await media.evaluate(() => fixtureAudio.pause());
  const nextMedia = await context.newPage(); await nextMedia.goto(base + '/?mode=audio');
  const nextId = await worker.evaluate(async base => (await chrome.tabs.query({ url: base + '/*' })).find(tab => tab.active).id, base);
  const popup2 = await context.newPage();
  await popup2.addInitScript(tabId => { const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async args => args.currentWindow ? [await chrome.tabs.get(tabId)] : query(args); }, nextId);
  await popup2.goto(`chrome-extension://${extensionId}/popup.html`); await popup2.getByText('Connected', { exact: true }).waitFor();
  await worker.evaluate(() => { globalThis.fixtureCaptureCounts = [];
    chrome.tabCapture.onStatusChanged.addListener(() => chrome.tabCapture.getCapturedTabs().then(tabs => fixtureCaptureCounts.push(tabs.filter(tab => tab.status === 'active' || tab.status === 'pending').length))); });
  await popup2.locator('#start').click();
  await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.some(tab => tab.tabId === nextId && tab.status === 'active'), 'Switch captured tab', 15000);
  await nextMedia.locator('#play').click();
  state = await until(status, x => x?.tabId === nextId && x?.frames >= Math.ceil(3000 / x.hop) && x?.outputRms > .005, 'AI in second selected tab');
  const records = await worker.evaluate(() => chrome.tabCapture.getCapturedTabs());
  result.captureRecordsAfterSwitch = records;
  console.log('Capture records after switch', JSON.stringify(records));
  const captures = records.filter(tab => tab.status === 'active' || tab.status === 'pending');
  assert.equal(captures.length, 1); assert.equal(captures[0].tabId, nextId);
  const maxSimultaneous = Math.max(...await worker.evaluate(() => fixtureCaptureCounts));
  assert.equal(maxSimultaneous, 1);
  result.singleTab = { maxSimultaneous, oldTabReleased: !captures.some(tab => tab.tabId === tabId), newTabProcessed: state.outputRms > .005 };
  console.log('PASS single-tab switching', JSON.stringify(result.singleTab));

  // Output the actual popup; no fake status or estimated metrics are inserted.
  await popup2.screenshot({ path: path.join(folder, 'popup.png'), fullPage: true });
  await nextMedia.evaluate(() => fixtureAudio.pause());
  await popup2.locator('#stop').click();
  await until(status, x => !x?.enabled, 'Stop');
  await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.every(tab => tab.status !== 'active' && tab.status !== 'pending'), 'Release captured tab', 10000);
  result.stop = { capturesRemaining: 0, offscreenRemaining: (await worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))).length };
  assert.equal(result.stop.offscreenRemaining, 0);
  // Stop during model startup must cancel pending initialization permanently.
  await popup2.locator('#start').click();
  await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.some(tab => tab.status === 'active' || tab.status === 'pending'), 'Capture during startup', 15000);
  await popup2.locator('#stop').click();
  await until(() => worker.evaluate(() => chrome.tabCapture.getCapturedTabs()), x => x.every(tab => tab.status !== 'active' && tab.status !== 'pending'), 'Stop during startup', 15000);
  await new Promise(resolve => setTimeout(resolve, 2000));
  assert.equal((await status()).enabled, false);
  assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))).length, 0);
  result.stopDuringStartup = { disabled: true, capturesRemaining: 0, offscreenRemaining: 0 };
  result.chrome = context.browser().version();
  result.pass = true;
} catch (error) {
  result.pass = false; result.error = error.stack; console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(process.env.UNVOCAL_RESULT || path.join(folder, gestureOnly ? 'gesture-result.json' : 'result.json'), JSON.stringify(result, null, 2));
  await context?.close(); server.close(); secondServer.close();
}
