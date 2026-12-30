import { readFile, readdir, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"));
for (const file of [manifest.background.service_worker, manifest.action.default_popup,
  ...manifest.web_accessible_resources.flatMap(item => item.resources)]) await access(`extension/${file}`);
for (const file of await readdir("extension")) {
  if (file.endsWith(".js")) {
    const result = spawnSync(process.execPath, ["--check", `extension/${file}`], { encoding: "utf8" });
    if (result.status) throw new Error(result.stderr);
  }
}
console.log("Manifest references and JavaScript syntax passed.");
