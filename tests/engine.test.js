import test from "node:test";
import assert from "node:assert/strict";
import { StreamEngine, DELAY } from "../extension/engine.js";
import { LENGTH, BLOCK, FADE, OUTPUT, analyze, subtract } from "../extension/spectral.js";
import * as demucs from "../scripts/htdemucs-spectral.mjs";

test("neural branch reconstruction preserves stereo time alignment", () => {
  const { LENGTH, BLOCK, FADE, OUTPUT, analyze, subtract } = demucs;
  const audio = new Float32Array(2*LENGTH);
  let seed = 7;
  for (let i = 0; i < audio.length; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    audio[i] = seed / 4294967296 - 0.5;
  }
  // The model intentionally omits the Nyquist bin. Suppress that bin in
  // this reconstruction fixture with a short symmetric smoothing kernel.
  for (let i=1; i<audio.length; i++) audio[i]=(audio[i]+audio[i-1])/2;
  const spectrum = analyze(audio);
  const result = subtract(audio, audio.map(x => x*0.25), spectrum.map(x => x*0.5));
  let error = 0, energy = 0;
  // The final reserve extends into HTDemucs' zero-padded iSTFT boundary.
  for (let i = 0; i < (BLOCK+FADE)*2; i++) {
    const expected = audio[(i%2)*LENGTH + LENGTH-OUTPUT + (i>>1)] * 0.25;
    error += (result[i]-expected)**2;
    energy += expected**2;
  }
  assert.ok(error/energy < 0.001);
});

test("overlapping stereo estimates stay aligned through multiple ring wraps", () => {
  const chunks = [];
  const engine = new StreamEngine({ emit: e => { if (e.type==="chunk") chunks.push(e); } });
  const output = [new Float32Array(128),new Float32Array(128)];
  const input = [new Float32Array(128).fill(0.7), new Float32Array(128).fill(-0.5)];
  for (let t = 0; t < DELAY*6; t+=128) {
    engine.process(input,output);
    for (const chunk of chunks.splice(0)) {
      const estimate = new Float32Array(OUTPUT*2);
      for (let i=0; i<estimate.length; i+=2) {
        estimate[i] = 0.25;
        estimate[i+1] = -0.125;
      }
      engine.accept(chunk.sequence,estimate);
    }
    if (t >= DELAY) {
      assert.ok(output[0].every(x => Math.abs(x-0.25)<1e-6));
      assert.ok(output[1].every(x => Math.abs(x+0.125)<1e-6));
    }
  }
  assert.equal(engine.missed,0);
  assert.equal(engine.underrunSamples,0);
  assert.equal(engine.thinSamples,0);
});

test("missed AI windows never open the original vocal path or extend the delay", () => {
  const engine = new StreamEngine({ emit: () => {} });
  const render = () => {
    const out = [new Float32Array(128),new Float32Array(128)];
    engine.process([new Float32Array(128).fill(0.7)],out);
    return out[0];
  };
  for (let t = 0; t < DELAY*4; t+=128) assert.ok(render().every(x=>x===0));
  assert.ok(engine.missed>0);
  engine.accept(0,new Float32Array(2*OUTPUT).fill(1));
  assert.ok(render().every(x=>x===0));
  engine.reset();
  engine.amount=0.5;
  for (let i=0; i<DELAY; i+=128) assert.ok(render().every(x=>x===0));
  assert.ok(render().every(x=>Math.abs(x-0.35)<1e-6));
});
