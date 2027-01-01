import test from "node:test";
import assert from "node:assert/strict";
import { createSpectral } from "../extension/spectral.js";

test("RoFormer STFT preserves both stereo channels, DC and Nyquist through reconstruction",()=>{
  const spectral=createSpectral({block:22050});
  const input=new Float32Array(spectral.length*2);
  let seed=42;
  for(let i=0;i<input.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    input[i]=(seed/4294967296-.5)*.1+(i<spectral.length?.03:-.02)+(i%2?.015:-.015);
  }
  const output=spectral.subtract(input,spectral.analyze(input));
  assert.ok(output.every(x=>Math.abs(x)<1e-6));
});

test("RoFormer extraction crops the lookahead without shifting the original mix",()=>{
  const spectral=createSpectral({frames:38});
  const input=Float32Array.from({length:spectral.length*2},(_,i)=>(i%spectral.length)/spectral.length*.1);
  const output=spectral.subtract(input,new Float32Array(4*spectral.bins*spectral.frames));
  for(let i=0;i<spectral.output;i++)for(let c=0;c<2;c++) assert.equal(output[2*i+c],input[c*spectral.length+spectral.start+i]);
});
