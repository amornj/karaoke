// Native Chrome with normal scheduling flags. Avoid attaching a page debugger,
// and record actual visibility separately from Chrome's active-tab status.
import {chromium} from '@playwright/test';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {cp,readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {simulateInference} from './fixture-inference.mjs';

const folder=path.resolve('.local/background-test');await mkdir(folder,{recursive:true});
const points=[],visibility=[];let phase='startup',base,completed=false,summary,browserVersion;
const backgroundSeconds=Number(process.env.BACKGROUND_SECONDS||12),tabSwitches=Number(process.env.TAB_SWITCHES||3);
assert.ok(Number.isFinite(backgroundSeconds)&&backgroundSeconds>=5&&backgroundSeconds<=600);
assert.ok(Number.isInteger(tabSwitches)&&tabSwitches>=1&&tabSwitches<=5);
const video=await readFile('.local/browser-test/noise-video.webm').catch(()=>{throw Error('First run VIDEO_TEST=1 npm run test:browser to create the local noise/video fixture.');});
const server=createServer(async(req,res)=>{
  if(req.url==='/status'||req.url==='/visibility') {
    let body='';for await(const part of req)body+=part;
    const data=JSON.parse(body);
    if(req.url==='/visibility')visibility.push({time:Date.now(),...data});
    else {
      const point={time:Date.now(),phase,...data};points.push(point);
      if(point.frames!==undefined)console.log(JSON.stringify(point));
    }
    res.end('ok');return;
  }
  if(req.url==='/video') {res.setHeader('Content-Type','video/webm');res.end(video);return;}
  if(req.url==='/player') {
    res.setHeader('Content-Type','text/html');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src 'self' https:; worker-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'");
    res.end(`<title>Local Karaoke background test</title><video controls autoplay loop width="800" src="/video"></video><script>
      function report(){fetch('/visibility',{method:'POST',body:JSON.stringify({visibility:document.visibilityState,hasFocus:document.hasFocus()})})}
      document.addEventListener('visibilitychange',report);report();
    </script>`);return;
  }
  res.setHeader('Content-Type','text/html');res.end('<title>Foreground test tab</title><h1>Local background scheduling test</h1>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
const build=path.join(folder,'build');await cp(process.env.EXTENSION_SOURCE||'extension',build,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(build,'manifest.json'),'utf8'));
manifest.host_permissions=['http://127.0.0.1/*'];
manifest.web_accessible_resources.forEach(r=>r.matches=['http://127.0.0.1/*']);
manifest.content_scripts=[{matches:['http://127.0.0.1/*'],js:['fixture-start.js'],run_at:'document_idle'}];
manifest.content_security_policy.extension_pages=manifest.content_security_policy.extension_pages.replace("connect-src 'self'",`connect-src 'self' ${base}`);
await writeFile(path.join(build,'manifest.json'),JSON.stringify(manifest));
await writeFile(path.join(build,'fixture-start.js'),"if(location.pathname==='/player')chrome.runtime.sendMessage({type:'fixture-enable'}).catch(()=>{});");
let background=await readFile(path.join(build,'background.js'),'utf8');
background=background.replace('https://www.youtube.com/',base+'/');
background+=`\nchrome.runtime.onMessage.addListener((message,sender)=>{
  if(message.type==='fixture-enable' && sender.tab) {
    handle({type:'start',tabId:sender.tab.id,options:{amount:1,pitch:0,formants:true,eq:Array(8).fill(0),low:10,high:21000,room:0,hall:0,chorus:0,volume:100,mode:'Natural'}},
      {id:chrome.runtime.id,url:chrome.runtime.getURL('popup.html')}).catch(e=>fetch('${base}/status',{method:'POST',body:JSON.stringify({error:e.message})}));
  }
  if(message.type==='page-status') {
    const {active,text,frames,missed,inference,latency,hop,epoch,underrunSamples,thinSamples,visibility,timings,arrivals,position}=message;
    fetch('${base}/status',{method:'POST',body:JSON.stringify({active,text,frames,missed,inference,latency,hop,epoch,underrunSamples,thinSamples,visibility,timings,arrivals,position,tabActive:sender.tab?.active,tabAudible:sender.tab?.audible})}).catch(()=>{});
  }
});\n`;
await writeFile(path.join(build,'background.js'),background);
const contentFile=path.join(build,'content.js');
await writeFile(contentFile,(await readFile(contentFile,'utf8'))
  .replace('active: Boolean(session), epoch, text,','active: Boolean(session), visibility: document.visibilityState, epoch, text,')
  .replace('thinSamples: data.thinSamples','thinSamples: data.thinSamples, timings: data.timings, arrivals: data.arrivals, position: data.position'));
const frameFile=path.join(build,'frame.js');
await writeFile(frameFile,(await readFile(frameFile,'utf8')).replace('https://www.youtube.com',base));
// Test-only clock probes distinguish worker scheduling from slow GPU calls.
// Keep these out of the shipped audio thread.
const workletFile=path.join(build,'audio-worklet.js');
await writeFile(workletFile,(await readFile(workletFile,'utf8'))
  .replace('super();','super(); this.arrivals=[];')
  .replace('{ ...event, epoch: this.epoch }',"{ ...event, epoch: this.epoch, sentAt: Date.now(), ...(event.type==='stats'?{position:this.engine.position,arrivals:this.arrivals.splice(0)}:{}) }")
  .replace('this.engine.accept(data.sequence, data.samples);','this.arrivals.push({sequence:data.sequence,position:this.engine.position}); this.engine.accept(data.sequence, data.samples);'));
const inferenceFile=path.join(build,'inference.js');
await writeFile(inferenceFile,simulateInference(await readFile(inferenceFile,'utf8'),process.env.TEST_AI_DELAY_MS).replaceAll('\r\n','\n')
  .replace('async function run(data) {','const deliveryTimings=[];\n  async function run(data) {')
  .replace('const t = performance.now();\n      const samples', 'const queued=Date.now()-data.sentAt;\n      const t = performance.now();\n      const samples')
  .replace('inference = performance.now() - t;','inference = performance.now() - t; deliveryTimings.push({sequence:data.sequence,queued,run:inference});')
  .replace('{ ...data, inference }','{ ...data, inference, timings:deliveryTimings.splice(0) }'));
if(process.env.TEST_DELAY_SAMPLES) {
  const engineFile=path.join(build,'engine.js');
  const delay=Number(process.env.TEST_DELAY_SAMPLES);
  assert.ok(Number.isInteger(delay)&&delay>=11264&&delay<=132352);
  await writeFile(engineFile,(await readFile(engineFile,'utf8')).replace(/export const DELAY = \d+;/,`export const DELAY = ${delay};`));
}
for(const file of [workletFile,inferenceFile]) {
  const checked=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
  if(checked.status)throw Error(checked.stderr);
}
async function replayBuffers(before,after) {
  const {StreamEngine}=await import('../extension/engine.js');
  const {createSpectral}=await import('../extension/spectral.js');
  const profile={block:Math.round((after.hop||100)*44.1)},spectral=createSpectral({frames:70,...profile});
  const arrivals=points.flatMap(x=>x.arrivals||[]).sort((a,b)=>a.position-b.position);
  const output=[new Float32Array(128),new Float32Array(128)],samples=new Float32Array(spectral.output*2),result=[];
  for(const delay of [11264,12416,12800,13312,14336,15488,16384,17664,22016,66176,73728,88320,110336].filter(x=>x>=spectral.output+spectral.lookahead)) {
    const engine=new StreamEngine({delay,profile,emit:()=>{}});
    // Replay the real sample clock and result deliveries, without redoing FFTs.
    engine.analyze=()=>engine.sequence++;
    let next=0,start;
    while(engine.position<after.position) {
      while(arrivals[next]?.position===engine.position)engine.accept(arrivals[next].sequence,samples),next++;
      if(engine.position===before.position)start={missed:engine.missed,underrun:engine.underrunSamples,thin:engine.thinSamples};
      const stop=Math.min(after.position,arrivals[next]?.position??Infinity,
        engine.position<before.position?before.position:Infinity,engine.position+128);
      const length=stop-engine.position;
      if(length<=0)throw Error('Invalid delivery replay order');
      engine.process([],length===128?output:output.map(x=>x.subarray(0,length)));
    }
    result.push({delayMs:delay*1000/44100,additionalLate:engine.missed-start.missed,
      additionalUnderrunSamples:engine.underrunSamples-start.underrun,additionalThinSamples:engine.thinSamples-start.thin});
  }
  return result;
}

const profile=path.join(folder,'profile-'+Date.now());await mkdir(profile,{recursive:true});
const processHandle=spawn(chromium.executablePath(),['--remote-debugging-port=0','--user-data-dir='+profile,
  '--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update',
  '--disable-extensions-except='+build,'--load-extension='+build,'--autoplay-policy=no-user-gesture-required',
  ...(process.env.AUDIBLE_TEST==='1'?[]:['--mute-audio']),'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket,id=0;const pending=new Map();
async function until(test,timeout=30000) {
  const end=Date.now()+timeout;
  while(!test()){if(points.some(x=>x.error))throw Error(points.find(x=>x.error).error);if(Date.now()>end)throw Error('Background fixture timed out: '+JSON.stringify(points.at(-1)));await new Promise(r=>setTimeout(r,100));}
}
let send;
try {
  let endpoint;
  for(let i=0;i<100;i++) {
    const data=await readFile(path.join(profile,'DevToolsActivePort'),'utf8').catch(()=>null);
    if(data){const[port,route]=data.trim().split('\n');endpoint=`ws://127.0.0.1:${port}${route}`;break;}
    await new Promise(r=>setTimeout(r,100));
  }
  if(!endpoint)throw Error('Chrome debugging endpoint did not start');
  socket=new WebSocket(endpoint);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=event=>{const value=JSON.parse(event.data);if(value.id){const task=pending.get(value.id);pending.delete(value.id);value.error?task.reject(Error(value.error.message)):task.resolve(value.result);}};
  send=(method,params={})=>new Promise((resolve,reject)=>{const next=++id;pending.set(next,{resolve,reject});socket.send(JSON.stringify({id:next,method,params}));});
  browserVersion=await send('Browser.getVersion');
  const player=await send('Target.createTarget',{url:base+'/player'});
  await until(()=>points.some(x=>x.frames*(x.hop||100)>=3000),60000);
  let cover,stressBefore,stressAfter;
  if(tabSwitches>1) {
    stressBefore=points.findLast(x=>x.frames);phase='switching';
    cover=await send('Target.createTarget',{url:base+'/cover'});
    for(let i=0;i<tabSwitches-1;i++) {
      if(i)await send('Target.activateTarget',{targetId:cover.targetId});
      await until(()=>points.at(-1)?.tabActive===false,5000);
      await new Promise(r=>setTimeout(r,2000));
      await send('Target.activateTarget',{targetId:player.targetId});
      await until(()=>points.at(-1)?.tabActive===true,5000);
      await new Promise(r=>setTimeout(r,1000));
    }
    stressAfter=points.findLast(x=>x.frames);
  }
  phase='foreground';await new Promise(r=>setTimeout(r,3000));
  phase='background';
  if(cover)await send('Target.activateTarget',{targetId:cover.targetId});
  else cover=await send('Target.createTarget',{url:base+'/cover'});
  await until(()=>points.at(-1)?.tabActive===false,5000);
  await new Promise(r=>setTimeout(r,backgroundSeconds*1000));
  phase='foreground-return';await send('Target.activateTarget',{targetId:player.targetId});
  await until(()=>points.at(-1)?.tabActive===true,5000);
  await new Promise(r=>setTimeout(r,3000));
  const before=points.findLast(x=>x.phase==='foreground'&&x.frames);
  const inactive=points.filter(x=>x.phase==='background'&&x.tabActive===false&&x.frames);
  const after=inactive.at(-1);
  assert.ok(after&&after.frames-before.frames>=backgroundSeconds*1000/(after.hop||100)*.8,'AI audio must keep progressing while another tab is selected');
  const deliveries=inactive.flatMap(x=>x.timings||[]);
  const durations=deliveries.map(x=>x.run).sort((a,b)=>a-b);
  summary={backgroundSeconds,tabSwitches,hopMs:after.hop||100,reportedVisibility:[...new Set(inactive.map(x=>x.visibility))],
    processedWindows:after.frames-before.frames,latencyMs:after.latency,
    additionalLate:after.missed-before.missed,additionalUnderrunSamples:after.underrunSamples-before.underrunSamples,
    additionalThinSamples:after.thinSamples-before.thinSamples,
    inferenceP50Ms:durations[Math.floor(durations.length*.5)],inferenceP95Ms:durations[Math.min(durations.length-1,Math.floor(durations.length*.95))],
    inferenceMaxMs:durations.at(-1),queueMaxMs:Math.max(...deliveries.map(x=>x.queued)),
    switching:stressBefore?{additionalLate:stressAfter.missed-stressBefore.missed,
      additionalUnderrunSamples:stressAfter.underrunSamples-stressBefore.underrunSamples,
      additionalThinSamples:stressAfter.thinSamples-stressBefore.thinSamples}:null,
    bufferReplays:await replayBuffers(stressBefore||before,after)};
  if(process.env.ASSERT_BACKGROUND==='1') {
    assert.ok(inactive.some(x=>x.visibility==='hidden'),'The fixture must actually enter hidden-page state');
    assert.equal(summary.additionalLate,0,'Inactive-tab playback must meet AI deadlines');
    assert.equal(summary.additionalUnderrunSamples,0,'Inactive-tab playback must not run out of AI audio');
    assert.equal(summary.additionalThinSamples,0,'Inactive-tab playback must retain full AI coverage');
    if(summary.switching)for(const count of Object.values(summary.switching))assert.equal(count,0,'Repeated tab switching must not interrupt AI playback');
  }
  completed=true;console.log('Background result:',JSON.stringify(summary));
} finally {
  await writeFile(process.env.BACKGROUND_RESULT||path.join(folder,'latest.json'),JSON.stringify({completed,normalThrottling:true,
    playerDebuggerAttached:false,muted:process.env.AUDIBLE_TEST!=='1',browserVersion,summary,visibility,points},null,2));
  if(send)await send('Browser.close').catch(()=>{});
  socket?.close();if(processHandle.exitCode===null)processHandle.kill();server.close();
}
