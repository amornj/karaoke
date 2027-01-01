// Test-only latency injection for exercising slow hardware scheduling.
// The real network still runs with unchanged weights and output samples.
export function simulateInference(source,milliseconds) {
  const delay=Number(milliseconds||0);
  if(!delay)return source;
  if(!Number.isFinite(delay)||delay<0||delay>2000)throw Error('Invalid simulated inference delay');
  for(const call of ['await fastSeparate(ort, session, probe);','await separate(ort, session, probe);',
    'const samples = await separate(ort, session, data.samples);']) {
    if(!source.includes(call))throw Error('Missing inference timing probe: '+call);
    source=source.replaceAll(call,call+' await fixtureInferenceWait();');
  }
  return `const fixtureInferenceWait=()=>new Promise(resolve=>setTimeout(resolve,${delay}));\n`+source;
}
