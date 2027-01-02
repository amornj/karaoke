import { effects } from './effects.js';

let current, generation = 0;
const rms = analyser => {
  const values = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(values);
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
};
function report(entry, text, extra = {}) {
  if (current !== entry) return;
  entry.text = text;
  chrome.runtime.sendMessage({ target: 'unvocal-background', id: entry.id,
    status: { enabled: true, active: Boolean(entry.node), text, ...extra } }).catch(() => {});
}

function disposeAI(entry) {
  clearTimeout(entry.startupTimer);
  entry.cancelStartup?.(); entry.cancelStartup = undefined;
  entry.worker?.terminate(); entry.port?.close();
  entry.worker = entry.port = undefined;
  entry.source?.disconnect();
  entry.node?.disconnect(); entry.node = undefined;
  entry.listeners?.abort(); entry.sound?.dispose(); entry.sound = undefined;
}

async function stop() {
  generation++;
  const entry = current; current = undefined;
  if (!entry) return;
  clearInterval(entry.watchdog);
  disposeAI(entry);
  entry.stream?.getTracks().forEach(track => track.stop());
  await entry.context?.close().catch(() => {});
}

async function fail(entry, error) {
  if (current !== entry) return;
  const text = 'AI stopped · original audio restored · ' + error.message;
  await stop();
  chrome.runtime.sendMessage({ target: 'unvocal-background', id: entry.id,
    status: { enabled: false, active: false, text } }).catch(() => {});
}

async function recover(entry, reason) {
  if (current !== entry || entry.preparing) return;
  const now = Date.now();
  entry.recoveries = entry.recoveries.filter(time => now - time < 60000);
  if (entry.recoveries.length >= 2) return fail(entry, Error(reason));
  entry.recoveries.push(now);
  entry.raw.gain.setValueAtTime(1, entry.context.currentTime);
  entry.wet.gain.setValueAtTime(0, entry.context.currentTime);
  disposeAI(entry);
  entry.source.connect(entry.inputMeter);
  entry.source.connect(entry.raw);
  report(entry, 'Reconnecting AI · original audio continues');
  prepareAI(entry).catch(error => fail(entry, error));
}

async function prepareAI(entry) {
  entry.preparing = true;
  const { context } = entry;
  await context.audioWorklet.addModule(chrome.runtime.getURL('audio-worklet.js'));
  if (current !== entry) return;
  const worker = entry.worker = new Worker('./inference.js', { type: 'module' });
  const { port1: port, port2 } = new MessageChannel();
  entry.port = port;
  worker.onerror = event => { event.preventDefault();
    if (entry.preparing) fail(entry, Error('AI worker stopped during startup'));
    else recover(entry, 'AI worker stopped');
  };
  const info = await new Promise((resolve, reject) => {
    entry.cancelStartup = () => reject(Error('Startup cancelled'));
    entry.startupTimer = setTimeout(() => reject(Error('WebGPU startup timed out')), 90000);
    port.onmessage = ({ data }) => data.type === 'ready' ? resolve(data) : reject(Error(data.message));
    worker.postMessage('init', [port2]);
  }).finally(() => { clearTimeout(entry.startupTimer); entry.cancelStartup = undefined; });
  if (current !== entry || entry.worker !== worker) return;
  entry.info = info;
  const node = entry.node = new AudioWorkletNode(context, 'local-karaoke', {
    processorOptions: { delay: info.delay, profile: info.profile },
    outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
  });
  entry.source.connect(node);
  entry.listeners = new AbortController();
  // The shared effect chain has no access to the website's player or DOM.
  entry.sound = effects(context, node, new EventTarget(), entry.listeners);
  await entry.sound.update(entry.options);
  if (current !== entry) return;
  node.onprocessorerror = () => recover(entry, 'Audio processor stopped');
  entry.preparing = false;
  entry.epoch = (entry.epoch || 0) + 1;
  port.onmessage = ({ data }) => {
    if (current !== entry || entry.port !== port) return;
    if (data.type === 'error') return recover(entry, data.message);
    if (data.type !== 'stats' || data.epoch !== entry.epoch) return;
    entry.lastProgress = context.currentTime;
    entry.latest = data;
    if (!entry.transitioned) {
      // The first stats arrive only after the worklet's buffer has filled.
      // Keep original audio audible until then, then crossfade once.
      entry.raw.gain.setTargetAtTime(0, context.currentTime, .02);
      entry.wet.gain.setTargetAtTime(1, context.currentTime, .02);
      entry.transitioned = true;
    }
    const latency = Math.round(info.delay * 1000 / context.sampleRate);
    const timing = `AI ${Math.round(data.inference)}/${info.hop} ms`;
    report(entry, `${data.missed / data.frames > .1 ? 'GPU overloaded' : 'WebGPU'} · ${timing} · ${latency} ms audio buffer · ${data.missed}/${data.frames} late`, {
      frames: data.frames, missed: data.missed, inference: data.inference, latency, hop: info.hop,
      benchmark: info.benchmark, underrunSamples: data.underrunSamples, thinSamples: data.thinSamples,
      inputRms: rms(entry.inputMeter), outputRms: rms(entry.outputMeter),
      inputSettings: entry.stream.getAudioTracks()[0]?.getSettings(),
    });
  };
  port.postMessage({ type: 'attach' }, [node.port]);
  port.postMessage({ type: 'reset', epoch: entry.epoch, amount: entry.options.amount });
  entry.lastProgress = context.currentTime;
  entry.transitioned = false;
  report(entry, 'AI connected · filling audio buffer');
}

async function begin(message) {
  await stop();
  const entry = current = { id: message.id, options: message.options, generation, recoveries: [] };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: message.streamId },
    }, video: false });
    if (current !== entry) { stream.getTracks().forEach(track => track.stop()); return; }
    entry.stream = stream;
    const context = entry.context = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
    entry.source = context.createMediaStreamSource(stream);
    entry.raw = context.createGain();
    entry.wet = context.createGain(); entry.wet.gain.value = 0;
    entry.inputMeter = context.createAnalyser();
    entry.outputMeter = context.createAnalyser();
    entry.inputMeter.fftSize = entry.outputMeter.fftSize = 2048;
    entry.source.connect(entry.inputMeter);
    entry.source.connect(entry.raw).connect(context.destination);
    // Route the shared sound effects through a monitored wet output.
    const destination = entry.destination = context.destination;
    entry.wet.connect(entry.outputMeter).connect(destination);
    Object.defineProperty(context, 'destination', { value: entry.wet });
    for (const track of stream.getTracks()) track.addEventListener('ended', () => fail(entry, Error('Tab audio capture ended')), { once: true });
    await context.resume();
    entry.watchdog = setInterval(() => {
      if (current !== entry) return;
      if (context.state === 'closed') return fail(entry, Error('Audio connection closed'));
      if ((context.state === 'suspended' || context.state === 'interrupted') && !entry.resuming) {
        entry.resuming = true;
        context.resume().then(() => {
          if (context.state === 'running') entry.resumeFailures = 0;
          else if ((entry.resumeFailures = (entry.resumeFailures || 0) + 1) >= 3) fail(entry, Error('Audio could not resume'));
        }, error => {
          if ((entry.resumeFailures = (entry.resumeFailures || 0) + 1) >= 3) fail(entry, error);
        }).finally(() => { entry.resuming = false; });
      }
      if (context.state === 'running' && !entry.preparing && context.currentTime - entry.lastProgress > 7)
        recover(entry, 'AI progress stopped');
    }, 1000);
    await prepareAI(entry);
  } catch (error) { await fail(entry, error); }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'unvocal-host') return;
  if (message.type === 'start') {
    begin(message).catch(() => {}); respond({ accepted: true });
  } else if (message.type === 'stop') {
    stop().then(() => respond({ stopped: true })); return true;
  } else if (message.type === 'adjust') {
    const entry = current;
    if (!entry || entry.id !== message.id) { respond({ error: 'Audio connection changed' }); return; }
    entry.options = message.options;
    Promise.resolve(entry.sound?.update(message.options)).then(() => respond({ adjusted: true }),
      error => respond({ error: error.message })); return true;
  }
});
