// Isolated, muted Chromium profile. Synthetic input or locally generated fixtures only.
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(".");
const server = createServer(async (request, response) => {
  const name = new URL(request.url, "http://localhost").pathname;
  if (name === "/") { response.end("<!doctype html><title>Local SCNet benchmark</title>"); return; }
  if(name==='/favicon.ico'){response.writeHead(204).end();return;}
  const runtime=/^\/extension\/[\w.-]+\.(?:mjs|js|wasm)$/.test(name);
  const transform=/^\/scripts\/(?:roformer|htdemucs)-spectral\.mjs$/.test(name);
  const fixture=/^\/\.local\/(?:scnet-\d+(?:-gpu)?|roformer-\d+)\.(?:onnx|input\.f32|reference\.f32|audio\.f32|backing\.f32)$/.test(name)
    || /^\/\.local\/(?:input\.f32|ref\.f32|htdemucs-vocals\.onnx|htdemucs-baseline\/vocals\.onnx)$/.test(name);
  if(!runtime && !transform && !fixture){response.writeHead(404).end();return;}
  const file = path.resolve(root, "." + decodeURIComponent(name));
  if (!file.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
  try {
    const mime = { ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" }[path.extname(file)] || "application/octet-stream";
    response.setHeader("Content-Type", mime);
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--mute-audio"] });
try {
  const page = await browser.newPage();
  page.on("console", message => { if (message.type() === "warning" || message.type() === "error") console.log(message.text().slice(0,700)); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const result = await page.evaluate(async ({ frames, runs, suffix, capture, basename, bins, pipeline }) => {
    const ort = await import("/extension/ort.webgpu.min.mjs");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = "/extension/";
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    ort.env.webgpu.adapter = adapter;
    const model = `/.local/${basename || 'scnet-'+frames+suffix}`;
    const inputFile=pipeline==='htdemucs'? '/.local/input.f32' : model+(pipeline?'.audio.f32':'.input.f32');
    const referenceFile=pipeline==='htdemucs'? '/.local/ref.f32' : model+(pipeline?'.backing.f32':'.reference.f32');
    const input = new Float32Array(await (await fetch(inputFile)).arrayBuffer());
    const ref = new Float32Array(await (await fetch(referenceFile)).arrayBuffer());
    const begin = performance.now();
    const session = await ort.InferenceSession.create(await (await fetch(pipeline==='htdemucs'?'/.local/htdemucs-baseline/vocals.onnx':model + ".onnx")).arrayBuffer(), { executionProviders: ["webgpu"], graphOptimizationLevel: "all", enableGraphCapture:capture, preferredOutputLocation:capture ? "gpu-buffer" : "cpu" });
    const startup = performance.now() - begin;
    let feed = pipeline?{}:{ spectrum: new ort.Tensor("float32", input, [1,4,bins,frames]) };
    if (capture) {
      const device = ort.env.webgpu.device;
      const buffer = device.createBuffer({ size:input.byteLength, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer,0,input);
      feed = { spectrum:ort.Tensor.fromGpuBuffer(buffer,{dataType:"float32",dims:[1,4,bins,frames]}) };
    }
    let separate;
    if(pipeline==='htdemucs') separate=(await import('/scripts/htdemucs-spectral.mjs')).separate;
    else if(pipeline) separate=(await import('/scripts/roformer-spectral.mjs')).createSpectral({frames}).separate;
    const run=pipeline? async()=>({vocals:{data:await separate(ort,session,input)}}):()=>session.run(feed);
    let out;
    for (let i=0; i<3; i++) out = await run();
    const timing=[];
    for (let i=0; i<runs; i++) {
      const t=performance.now(); out=await run();
      if (capture) await out.vocals.getData();
      timing.push(performance.now()-t);
    }
    const actual = capture ? await out.vocals.getData() : out.vocals.data;
    let error=0, power=0, maximum=0;
    for (let i=0; i<ref.length; i++) { error+=(actual[i]-ref[i])**2; power+=ref[i]**2; maximum=Math.max(maximum,Math.abs(actual[i]-ref[i])); }
    timing.sort((a,b)=>a-b);
    await session.release();
    return { model, frames, runs, suffix, capture, pipeline, gpu: adapter.info?.architecture, startup, p50:timing[Math.floor(runs*.5)], p95:timing[Math.min(runs-1,Math.floor(runs*.95))], max:timing.at(-1), referenceSNR:10*Math.log10(power/error), maxError:maximum, finite:actual.every(Number.isFinite), timings:timing };
  }, { frames:Number(process.env.SCNET_FRAMES || 16), runs:Number(process.env.RUNS || 20), suffix:process.env.SCNET_SUFFIX || "", capture:process.env.CAPTURE === "1", basename:process.env.MODEL_BASENAME || "", bins:Number(process.env.BINS || 2049),pipeline:process.env.PIPELINE || "" });
  await writeFile(`${result.model.slice(1)}${result.pipeline?'-pipeline':''}${result.capture?'-capture':''}-benchmark.json`, JSON.stringify(result,null,2));
  const { timings, ...summary } = result;
  console.log(JSON.stringify(summary));
} finally { await browser.close(); server.close(); }
