// Original vector artwork and an actual extension popup, rendered for the store.
// The temporary preview page is never included in the extension package.
import { chromium } from '@playwright/test';
import { mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve(process.env.STORE_ASSETS || 'docs/store-assets');
const source = path.resolve(process.env.STORE_SOURCE || 'extension');
const brand = process.env.STORE_BRAND || 'YouTube Karaoke';
await mkdir(output, { recursive: true });
await mkdir('extension/icons', { recursive: true });
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect x="8" y="8" width="112" height="112" rx="30" fill="#c4f176"/><path d="M53 43V82M91 34V73M53 43L91 34V48L53 57Z" fill="#1a311a" stroke="#1a311a" stroke-width="7" stroke-linejoin="round"/><ellipse cx="42" cy="86" rx="15" ry="11" transform="rotate(-18 42 86)" fill="#1a311a"/><ellipse cx="80" cy="77" rx="15" ry="11" transform="rotate(-18 80 77)" fill="#1a311a"/></svg>`;
await writeFile(path.join(output, 'icon.svg'), icon);
if (!process.env.STORE_REUSE_ICONS) {
const iconBrowser = await chromium.launch({ headless: true });
try {
  const page = await iconBrowser.newPage();
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{width:100vw;height:100vh;display:block}</style>${icon}`);
    await page.screenshot({ path: `extension/icons/icon-${size}.png`, omitBackground: true });
  }
} finally { await iconBrowser.close(); }
}

const build = path.resolve('.local/store-preview/build');
await cp(source, build, { recursive: true });
const preview = `<!doctype html><html lang="en"><meta charset="utf-8"><title>YouTube Karaoke store preview</title><style>
*{box-sizing:border-box}body{margin:0;width:1280px;height:800px;background:#101713;color:#eef4ed;font-family:"Segoe UI",sans-serif;display:flex;align-items:center;gap:72px;padding:70px 74px}.copy{width:692px}.eyebrow{color:#c4f176;letter-spacing:3px;font-size:16px;font-weight:600}h1{font-size:62px;line-height:1.05;letter-spacing:-2px;margin:25px 0}h2{font-size:28px;line-height:1.3;font-weight:400;margin:0 0 35px;color:#bdcdb8}p{font-size:21px;line-height:1.5;margin:12px 0}strong{color:#c4f176}small{display:block;margin-top:32px;font-size:15px;line-height:1.55;color:#a1b19d}iframe{display:block;border:1px solid #354536;border-radius:16px;width:370px;height:586px;box-shadow:0 20px 70px #0008;flex:none}
</style><section class="copy"><div class="eyebrow">ON-DEVICE AI · WEBGPU</div><h1>YouTube Karaoke</h1><h2>Your familiar music.<br>More room for the instruments.</h2><p><strong>1.</strong> Open a YouTube video.</p><p><strong>2.</strong> Choose “Remove vocals in this tab”.</p><p><strong>3.</strong> Adjust the mix and make it yours.</p><small>No separate server or cloud audio upload.<br>Capable hardware recommended. Startup and audio delay vary.<br>Independent extension; not affiliated with YouTube or Google.</small></section><iframe title="Actual extension controls" src="popup.html"></iframe></html>`;
await writeFile(path.join(build, 'store-preview.html'), preview.replaceAll('YouTube Karaoke', brand).replace('Open a YouTube video.', 'Open a music website.'));
const context = await chromium.launchPersistentContext(path.resolve(`.local/store-preview/profile-${Date.now()}`), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`, '--mute-audio'],
});
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/store-preview.html`);
  await page.frameLocator('iframe').locator('#connection').getByText('Connected', { exact: true }).waitFor({ timeout: 30000 });
  await page.screenshot({ path: path.join(output, 'screenshot-1280x800.png') });
  const popup = page.frameLocator('iframe');
  console.log('Actual popup:', await popup.locator('body').innerText());
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;width:440px;height:280px;background:#101713;color:#eef4ed;font-family:"Segoe UI",sans-serif;padding:30px}svg{width:64px;height:64px}h1{font-size:30px;margin:14px 0 6px;letter-spacing:-1px}p{font-size:17px;color:#c4f176;margin:0;line-height:1.5}small{display:block;margin-top:12px;color:#a1b19d;font-size:12px}</style>${icon}<h1>YouTube Karaoke</h1><p>Local AI vocal reduction.</p><small>WebGPU · No separate server · Capable hardware recommended</small>`);
  if (brand !== 'YouTube Karaoke') await page.locator('h1').evaluate((element, value) => { element.textContent = value; }, brand);
  await page.screenshot({ path: path.join(output, 'promo-440x280.png') });
} finally { await context.close(); }
console.log('Created original icons, store screenshot and optional promotional tile.');
