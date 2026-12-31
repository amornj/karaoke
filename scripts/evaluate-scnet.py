"""Controlled local speech/instrumental test; not a singing benchmark.

Inputs are original generated Sound recordings, kept under .local/scnet-test.
Compare rolling context lengths and right context against the known backing.
"""
import json
import math
from pathlib import Path
import sys
import time
import wave

import numpy as np
import torch
from torchaudio.functional import resample

sys.path.insert(0, str(Path(__file__).resolve().parent))
from importlib.util import spec_from_file_location, module_from_spec
spec = spec_from_file_location("scnet_export", Path(__file__).with_name("export-scnet.py"))
export = module_from_spec(spec)
spec.loader.exec_module(export)
ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / ".local/scnet-test"
DIRECTORY.mkdir(parents=True,exist_ok=True)
RATE = 44100


def read(name):
    source=ROOT/"tests/fixtures"/name if name in ("instrumental.wav","speech.wav") else DIRECTORY/name
    with wave.open(str(source)) as reader:
        samples = np.frombuffer(reader.readframes(reader.getnframes()), dtype="<i2").reshape(-1, reader.getnchannels()).T.astype(np.float32) / 32768
        return resample(torch.from_numpy(samples), reader.getframerate(), RATE).numpy().copy()


def write(name, samples):
    with wave.open(str(DIRECTORY / name), "wb") as writer:
        writer.setnchannels(2)
        writer.setsampwidth(2)
        writer.setframerate(RATE)
        writer.writeframes((np.clip(samples.T, -1, 1) * 32767).astype("<i2").tobytes())


def scores(estimate, target):
    # Fixed-gain error retains attenuation/distortion, unlike scale-invariant SDR.
    error = estimate - target
    power = np.mean(target**2)
    windows = [10*np.log10((np.mean(target[:,start:start+RATE]**2)+1e-12)/(np.mean(error[:,start:start+RATE]**2)+1e-12)) for start in range(RATE, target.shape[-1]-RATE, RATE)]
    return {"backing_snr_db": float(10*np.log10((power+1e-12)/(np.mean(error**2)+1e-12))), "worst_second_db": float(min(windows)), "median_second_db": float(np.median(windows))}


@torch.inference_mode()
def main():
    torch.set_num_threads(4)
    music, speech = read("instrumental.wav"), read("speech.wav")
    music *= .08 / np.sqrt(np.mean(music**2))
    speech *= .08 / np.sqrt(np.mean(speech**2))
    # The original clip and all component targets are known and reproducible.
    mixture = music + speech
    write("mixture.wav", mixture)
    write("target-backing.wav", music)
    write("target-voice.wav", speech)
    model = export.load_model().cuda()
    n = 12*RATE
    mixture, music, speech = mixture[:,:n], music[:,:n], speech[:,:n]
    source = torch.from_numpy(mixture).cuda()
    vocal = model.sources.index("vocals")
    full = mixture - model(source[None])[0,vocal].cpu().numpy()
    results = [{"mode":"full-12s", **scores(full,music)}]
    print(json.dumps(results[-1]),flush=True)
    write("full-context-backing.wav",full)
    block, fade = 2048, 1024
    for frames in (8,16,32,64,128):
        length = (frames-2)*1024
        for lookahead in (1024,2048,4096):
            if block + fade + lookahead > length: continue
            estimate = np.zeros_like(mixture)
            weight = np.zeros(n,dtype=np.float32)
            began=time.perf_counter()
            for start in range(0,n,block):
                end = start + block + fade + lookahead
                begin = end - length
                chunk = torch.zeros((2,length),device="cuda")
                a,b=max(0,begin),min(n,end)
                chunk[:,a-begin:b-begin] = source[:,a:b]
                out = model(chunk[None])[0,vocal,:,length-lookahead-block-fade:length-lookahead].cpu().numpy()
                count = min(block+fade,n-start)
                gain=np.ones(block+fade,dtype=np.float32)
                gain[:fade]=np.arange(fade)/fade
                gain[-fade:]=np.arange(fade,0,-1)/fade
                estimate[:,start:start+count] += out[:,:count]*gain[:count]
                weight[start:start+count] += gain[:count]
            estimate /= np.maximum(weight,1e-8)
            backing = mixture-estimate
            result={"frames":frames,"context_ms":round(length/RATE*1000,2),"lookahead_ms":round(lookahead/RATE*1000,2),"collection_ms":round((block+fade+lookahead)/RATE*1000,2),"seconds":round(time.perf_counter()-began,2),**scores(backing,music)}
            results.append(result)
            print(json.dumps(result),flush=True)
            write(f"backing-{frames}-{lookahead}.wav",backing)
            (DIRECTORY/"quality.json").write_text(json.dumps(results,indent=2))


if __name__ == "__main__": main()
