import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';

const destination = path.resolve(process.env.UNVOCAL_BUILD || '.local/unvocal/build');
await mkdir(destination, { recursive: true });
const source = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
const model = JSON.parse(await readFile('extension/model.json', 'utf8'));
const shared = ['audio-worklet.js', 'engine.js', 'spectral.js', 'inference.js', 'model-loader.js', 'model.json',
  'effects.js', 'key-worklet.js', 'pitch-fft.js', 'stretch.mjs', 'pitch.wasm', 'ort.webgpu.min.mjs',
  'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm', 'popup.css', 'NOTICE.txt',
  ...model.parts.map(part => part.file)];
for (const file of shared) await cp('extension/' + file, path.join(destination, file));
await writeFile(path.join(destination, 'NOTICE.txt'), (await readFile('extension/NOTICE.txt', 'utf8'))
  .replace(/^YouTube Karaoke[^\r\n]*/, 'Unvocal 0.5.0 (formerly YouTube Karaoke / Local Karaoke)'));
await cp('extension/icons', path.join(destination, 'icons'), { recursive: true });
for (const file of ['background.js', 'offscreen.js', 'offscreen.html'])
  await cp('experiments/unvocal/' + file, path.join(destination, file));
const manifest = { manifest_version: 3, name: 'Unvocal', version: '0.5.0',
  description: 'Reduce vocals in one selected music tab with local AI. Instrumental listening, karaoke, pitch controls and sound effects.',
  minimum_chrome_version: '132', permissions: ['activeTab', 'tabCapture', 'storage', 'offscreen'],
  icons: source.icons, background: source.background,
  action: { ...source.action, default_title: 'Unvocal' }, content_security_policy: source.content_security_policy };
await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const html = (await readFile('extension/popup.html', 'utf8')).replaceAll('YouTube Karaoke', 'Unvocal')
  .replace('Save for this song', 'Save settings').replace('Audio stays on this PC', 'One selected tab · Local audio');
await writeFile(path.join(destination, 'popup.html'), html);
let popup = await readFile('extension/popup.js', 'utf8');
popup = popup.replace('const key = song ? "track:" + song : "options";', 'const key = "unvocal-options";')
  .replace(/^const url = .*\r?\n/m, '').replace(/^const song = .*\r?\n/m, '')
  .replace('status(song ? "Saved for this video" : "Saved as defaults");', 'status("Settings saved on this computer");')
  .replace('if (live.options) options', 'if (live.enabled && live.options) options');
await writeFile(path.join(destination, 'popup.js'), popup);
console.log(destination);
