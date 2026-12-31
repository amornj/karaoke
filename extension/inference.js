import { bufferFor } from "./engine.js";
import * as ort from "./ort.webgpu.min.mjs";
import { separate, LENGTH } from "./spectral.js";

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL(".", import.meta.url).href;

async function initialize(port) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("Enable Chrome graphics acceleration and restart Chrome.");
  ort.env.webgpu.adapter = adapter;
  const response = await fetch(new URL("./vocals.onnx", import.meta.url));
  if (!response.ok) throw new Error("Missing bundled vocal model. Reinstall the complete extension folder.");
  const weights = await response.arrayBuffer();
  const session = await ort.InferenceSession.create(weights, {
    executionProviders: ["webgpu"], graphOptimizationLevel: "all",
  });
  const probe = new Float32Array(LENGTH * 2);
  for (let i = 0; i < probe.length; i++) probe[i] = (Math.random()-0.5)*0.02;
  await separate(ort, session, probe);
  const timings = [];
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    await separate(ort, session, probe);
    timings.push(performance.now() - t);
  }
  const delay = bufferFor(Math.max(...timings));
  if (!ort.env.webgpu.device) throw new Error("WebGPU device initialization failed.");
  ort.env.webgpu.device.lost.then(() => port.postMessage({ type: "error", message: "WebGPU device lost. Restart processing." }));
  let audioPort, activeEpoch, busy = false, pending, inference = 0, failed = false;
  async function run(data) {
    if (failed) return;
    if (busy) { pending = data; return; }
    busy = true;
    const destination = audioPort;
    try {
      const t = performance.now();
      const samples = await separate(ort, session, data.samples);
      inference = performance.now() - t;
      if (!samples.every(Number.isFinite)) throw new Error("Invalid vocal estimate");
      if (destination === audioPort && data.epoch === activeEpoch) {
        destination.postMessage({ type: "result", sequence: data.sequence, epoch: data.epoch, samples }, [samples.buffer]);
      }
    } catch (e) { failed = true; port.postMessage({ type: "error", message: e.message }); }
    finally {
      busy = false;
      if (pending) {
        const next = pending;
        pending = undefined;
        run(next);
      }
    }
  }
  port.onmessage = event => {
    if (event.data.type === "attach") {
      audioPort?.close();
      pending = undefined;
      audioPort = event.ports[0];
      const currentPort = audioPort;
      audioPort.onmessage = ({data}) => {
        if (currentPort !== audioPort || data.epoch !== activeEpoch) return;
        if (data.type === "stats") port.postMessage({ ...data, inference });
        else run(data);
      };
    } else {
      if (event.data.type === "reset" || event.data.type === "pause") {
        activeEpoch = event.data.epoch;
        pending = undefined;
      }
      audioPort?.postMessage(event.data);
    }
  };
  port.postMessage({ type: "ready", delay, name: adapter.info?.description || adapter.info?.architecture || "WebGPU" });
}


self.onmessage = event => {
  const port = event.ports[0];
  initialize(port).catch(error => port.postMessage({ type: "error", message: error.message }));
};
