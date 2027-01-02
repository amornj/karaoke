// Test harness only. build-unvocal.mjs never copies this into a preview package.
let probes;
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'unvocal-fixture') return;
  if (message.type === 'record-start') {
    (async () => {
      const entry = globalThis.fixtureEntry();
      await entry.context.audioWorklet.addModule('fixture-recorder.js');
      probes = ['input', 'output'].map(name => {
        const source = name === 'input' ? entry.source : entry.outputMeter;
        const node = new AudioWorkletNode(entry.context, 'fixture-recorder', { outputChannelCount: [2], channelCount: 2 });
        const chunks = [];
        node.port.onmessage = ({ data }) => chunks.push({ at: data.at, samples: Array.from(data.samples) });
        source.connect(node).connect(entry.destination);
        return { name, source, node, chunks };
      });
      return { started: true, sampleRate: entry.context.sampleRate, delay: entry.info.delay };
    })().then(respond, error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'record-stop') {
    const output = {};
    for (const probe of probes) {
      probe.source.disconnect(probe.node); probe.node.disconnect(); probe.node.port.close();
      output[probe.name] = probe.chunks;
    }
    probes = undefined; respond(output);
  }
});
