import { readFile, readdir, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"));
const model = JSON.parse(await readFile("extension/model.json", "utf8"));
for (const file of [manifest.background.service_worker, "popup.html", ...Object.values(manifest.icons || {}),
  "model.json", "model-loader.js", ...model.parts.map(part=>part.file), "inference.js", "content.js", "frame.js", "gpu-host.js", "offscreen.js", "offscreen.html", "ort.webgpu.min.mjs",
  ...manifest.web_accessible_resources.flatMap(item => item.resources)]) await access(`extension/${file}`);
for (const file of await readdir("extension")) {
  if (file.match(/\.m?js$/)) {
    const result = spawnSync(process.execPath, ["--check", `extension/${file}`], { encoding: "utf8" });
    if (result.status) throw new Error(result.stderr);
  }
}
const whole=createHash("sha256");
let size=0;
for(const part of model.parts) {
  const bytes=await readFile('extension/'+part.file);
  if(bytes.length!==part.bytes || createHash('sha256').update(bytes).digest('hex')!==part.sha256) throw Error('Invalid model part: '+part.file);
  size+=bytes.length;whole.update(bytes);
}
if(size!==model.bytes || whole.digest('hex')!==model.sha256) throw Error('Model checksum mismatch');
console.log("Manifest references and JavaScript syntax passed.");
