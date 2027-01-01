import test from 'node:test';
import assert from 'node:assert/strict';
import {selectProfile,bufferFor,StreamEngine} from '../extension/engine.js';
import {createSpectral} from '../extension/spectral.js';

test('fast GPUs keep the previous latency while slow GPUs get fewer inferences and more headroom',()=>{
  const fast=selectProfile(60),slow=selectProfile(300);
  assert.equal(fast.block,4410);
  assert.equal(bufferFor(60,fast),15488);
  assert.equal(slow.block,22050);
  assert.ok(bufferFor(350,slow)/44.1>=1500);
  assert.equal(createSpectral({...fast}).length,createSpectral({...slow}).length);
});

test('500 ms estimates delivered after 350 ms stay aligned and continuous through ring wraps',()=>{
  const profile=selectProfile(300),spectral=createSpectral(profile);
  const delay=bufferFor(350,profile),pending=[];
  const left=t=>Math.sin(t*.013)*.35+Math.cos(t*.004)*.04;
  const right=t=>Math.cos(t*.007)*.23;
  const engine=new StreamEngine({profile,delay,emit:event=>{
    if(event.type!=='chunk')return;
    const samples=new Float32Array(spectral.output*2);
    for(let i=0;i<spectral.output;i++)for(let c=0;c<2;c++)
      samples[2*i+c]=event.samples[c*spectral.length+spectral.start+i]*.5;
    pending.push({due:engine.position+15488,sequence:event.sequence,samples});
  }});
  const input=[new Float32Array(128),new Float32Array(128)],output=input.map(()=>new Float32Array(128));
  for(let position=0;position<delay*4;position+=128) {
    for(let i=0;i<128;i++){input[0][i]=left(position+i);input[1][i]=right(position+i);}
    engine.process(input,output);
    while(pending[0]?.due<=engine.position){const result=pending.shift();engine.accept(result.sequence,result.samples);}
    if(position>=delay)for(let i=0;i<128;i++) {
      assert.ok(Math.abs(output[0][i]-left(position+i-delay)*.5)<1e-6);
      assert.ok(Math.abs(output[1][i]-right(position+i-delay)*.5)<1e-6);
    }
  }
  assert.equal(engine.missed,0);
  assert.equal(engine.underrunSamples,0);
  assert.equal(engine.thinSamples,0);
});
