// Produce a separate candidate build. The installed extension stays untouched.
import { cp, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

const frames=Number(process.env.ROFORMER_FRAMES || 70);
const directory=path.resolve(`.local/candidate-roformer-${frames}`);
await mkdir(directory,{recursive:true});
await cp("extension",directory,{recursive:true});
execFileSync(path.resolve(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python'),['scripts/pack-roformer.py','--frames',String(frames),'--output',directory]);
let spectral=await readFile("extension/spectral.js","utf8");
spectral=spectral.replace(/const config=createSpectral\([^;]*\);/,`const config=createSpectral({frames:${frames}});`);
await writeFile(path.join(directory,"spectral.js"),spectral);
let engine=await readFile("extension/engine.js","utf8");
engine=engine.replace(/export const DELAY = \d+;/,"export const DELAY = 11264;");
const forced=Number(process.env.DELAY_SAMPLES || 0);
if(forced)engine=engine.replace(/export function bufferFor\([^)]*\) \{[^}]*\}/,`export function bufferFor() { return ${forced}; }`);
await writeFile(path.join(directory,"engine.js"),engine);
const popup=await readFile(path.join(directory,"popup.html"),"utf8");
await writeFile(path.join(directory,"popup.html"),popup.replace("HTDemucs · WebGPU","Mel-Band RoFormer · WebGPU"));
console.log(directory);
