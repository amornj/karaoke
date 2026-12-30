import Stretch from "./stretch.mjs";

function impulse(context, seconds) {
  const buffer = context.createBuffer(2, Math.round(seconds * context.sampleRate), context.sampleRate);
  for (let c = 0; c < 2; c++) {
    const samples = buffer.getChannelData(c);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = (Math.random()*2-1) * (1-i/samples.length)**3;
    }
  }
  return buffer;
}

export function effects(context, input, video, listeners) {
  const chain = [context.createGain()];
  const eq = [63,125,250,500,1000,2000,4000,8000].map(frequency => {
    const band = context.createBiquadFilter();
    band.type = "peaking";
    band.frequency.value = frequency;
    band.Q.value = 1.4;
    return band;
  });
  const low = context.createBiquadFilter(), high = context.createBiquadFilter();
  low.type = "highpass";
  high.type = "lowpass";
  chain.push(...eq, low, high);
  const master = context.createGain();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -2;
  limiter.knee.value = 1;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.09;
  const end = chain.at(-1);
  chain.reduce((previous, next) => previous.connect(next));
  end.connect(master);
  master.connect(limiter).connect(context.destination);
  const chorus = context.createDelay(0.05);
  chorus.delayTime.value = 0.017;
  const lfo = context.createOscillator();
  lfo.frequency.value = 0.83;
  const depth = context.createGain();
  depth.gain.value = 0.003;
  lfo.connect(depth).connect(chorus.delayTime);
  lfo.start();
  function send(effect) {
    const level = context.createGain();
    level.gain.value = 0;
    end.connect(effect).connect(level).connect(master);
    return level;
  }
  const width = send(chorus);
  const room = context.createConvolver();
  const hall = context.createConvolver();
  const roomMix = send(room), hallMix = send(hall);
  let pitch, loading, revision = 0;
  input.connect(chain[0]);
  const set = (param, value) => param.setTargetAtTime(value, context.currentTime, 0.015);

  async function update(settings) {
    const id = ++revision;
    const shift = Number(settings.pitch || 0);
    if (shift && !pitch) {
      loading ??= (async () => {
        try {
          const url = chrome.runtime.getURL("pitch.wasm");
          const compiled = await WebAssembly.compile(await (await fetch(url)).arrayBuffer());
          Stretch.moduleUrl = chrome.runtime.getURL("stretch.mjs");
          const processor = await Promise.race([Stretch(context, { outputChannelCount: [2], processorOptions: { compiled } }),
            new Promise((_,reject) => setTimeout(() => reject(Error("Pitch loading timeout")), 3500))]);
          await processor.configure({ blockMs: 60, intervalMs: 15, splitComputation: true });
          return processor;
        } catch {
          // Some page policies prevent compiling WASM for a page audio worklet.
          await context.audioWorklet.addModule(chrome.runtime.getURL("key-worklet.js"));
          const processor = new AudioWorkletNode(context, "karaoke-key", {
            outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
          });
          processor.schedule = options => processor.port.postMessage(options);
          processor.stop = () => processor.port.close();
          return processor;
        }
      })();
      pitch = await loading;
      if (id !== revision) return;
    }
    if (shift) await pitch.schedule({ active: true, semitones: shift, formantCompensation: !!settings.formants });
    if (id !== revision) return;
    if (Boolean(shift) !== Boolean(chain.shifted)) {
      input.disconnect();
      pitch?.disconnect();
      if (shift) input.connect(pitch).connect(chain[0]);
      else input.connect(chain[0]);
      chain.shifted = Boolean(shift);
    }
    for (const [i, band] of eq.entries()) set(band.gain, settings.eq?.[i] ?? 0);
    set(low.frequency, settings.low || 10);
    set(high.frequency, settings.high || 21000);
    if (settings.room && !room.buffer) room.buffer = impulse(context, 0.65);
    if (settings.hall && !hall.buffer) hall.buffer = impulse(context, 2.3);
    set(width.gain, (settings.chorus || 0)/100);
    set(roomMix.gain, (settings.room || 0)/100);
    set(hallMix.gain, (settings.hall || 0)/100);
    set(master.gain, (settings.volume ?? 100)/100);
    input.port.postMessage({ type: "mix", amount: settings.amount });
  }

  let a, b;
  video.addEventListener("timeupdate", () => {
    if (b !== undefined && video.currentTime >= b) video.currentTime = a;
  }, { signal: listeners.signal });
  function transport(action) {
    if (action === "toggle") return video.paused ? video.play() : video.pause();
    if (action === "previous" || action === "next") {
      const button = document.querySelector(action === "next" ? ".ytp-next-button" : ".ytp-prev-button");
      if (!button) throw new Error("This player has no such track control.");
      button.click();
    } else if (action === "back" || action === "forward") {
      video.currentTime = Math.max(0, video.currentTime + (action === "back" ? -5 : 5));
    } else if (action === "a") {
      a = video.currentTime;
      b = undefined;
      return { note: "Loop start saved at " + a.toFixed(1) + " s" };
    } else if (action === "b") {
      if (a === undefined || video.currentTime < a + 0.5) throw new Error("Set A first, then B at least 0.5 seconds later.");
      b = video.currentTime;
      return { note: "Loop " + a.toFixed(1) + " – " + b.toFixed(1) + " s" };
    } else if (action === "clear") {
      a = b = undefined;
      return { note: "Loop off" };
    }
  }

  function dispose() {
    revision++;
    lfo.stop();
    pitch?.stop();
    pitch?.disconnect();
    limiter.disconnect();
    for (const item of [...chain, chorus, room, hall, master]) item.disconnect();
  }
  return { update, dispose, transport };
}
