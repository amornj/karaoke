"""Compare the shipped live separator and candidate checkpoints on local fixtures.

The fixtures are original generated instrumental and dry speech, not a music
benchmark. No music is downloaded. Each candidate uses the same mixture.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import time

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("TORCH_HOME", str(ROOT / ".local/models"))


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


fixture = module("local_fixture", ROOT / "scripts/evaluate-scnet.py")


def load(name):
    if name == "scnet":
        model = fixture.export.load_model()
    elif name == "htdemucs":
        from demucs.pretrained import get_model
        model = get_model("htdemucs").models[0].eval()
        model.use_train_segment = False
    else:
        exporter = module("roformer_export", ROOT / ".local/roformer/export-roformer.py")
        model, _ = exporter.load(ROOT / ".local/roformer")
    model = model.eval().cuda()
    def vocals(audio):
        estimate = model(audio)
        if estimate.ndim == 3: return estimate[0]
        return estimate[0, model.sources.index("vocals") if hasattr(model, "sources") else 0]
    return model, vocals


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=["htdemucs", "scnet", "roformer"], required=True)
    parser.add_argument("--seconds", type=int, default=12)
    parser.add_argument("--variant", choices=["dry", "offcenter", "quiet"], default="dry")
    parser.add_argument("--profiles", help="comma-separated profile names")
    args = parser.parse_args()
    torch.set_num_threads(4)
    music, speech = fixture.read("instrumental.wav"), fixture.read("speech.wav")
    music *= .08 / np.sqrt(np.mean(music**2))
    speech *= .08 / np.sqrt(np.mean(speech**2))
    if args.variant == "offcenter":
        mono=speech.mean(0)
        speech=np.stack((mono*.35,mono))
        for delay,gain in ((7497,.25),(11907,.15)):
            speech[:,delay:]+=np.stack((mono,mono*.6))[:,:-delay]*gain
    elif args.variant == "quiet": speech *= .375
    n = min(music.shape[-1], speech.shape[-1], args.seconds*44100)
    music, speech = music[:,:n], speech[:,:n]
    mixture = music + speech
    source = torch.from_numpy(mixture).cuda()
    model, vocals = load(args.model)
    results = []
    if args.model == "htdemucs":
        # Current shipped extraction: last 7168 frames; 5120 hop; 1024 fade.
        profiles = [("shipped",16384,5120,1024,1024,0), ("past-0.7s",32768,5120,1024,1024,0)]
    elif args.model == "scnet":
        profiles = [("short",14336,2048,1024,0,1024), ("context-0.7s",30720,2048,1024,0,2048)]
    else:
        profiles = [("short",16317,4410,882,0,882), ("context-0.7s",30429,4410,882,0,882), ("context-1.5s",65709,4410,882,0,1764), ("live-0.7s",30429,4410,882,882,882),
                    ("hop-250ms",30429,11025,882,882,882), ("hop-400ms",30429,17640,882,882,882), ("hop-500ms",30429,22050,882,882,882)]
    for label,length,block,fade,reserve,lookahead in profiles:
        if args.profiles and label not in args.profiles.split(","): continue
        backing = np.zeros_like(mixture)
        previous = None
        timings = []
        for start in range(0,n,block):
            emitted = block+fade+reserve
            end = start + emitted + lookahead
            begin = end-length
            segment=torch.zeros((2,length),device="cuda")
            a,b=max(0,begin),min(n,end)
            segment[:,a-begin:b-begin]=source[:,a:b]
            torch.cuda.synchronize();t=time.perf_counter()
            vocal=vocals(segment[None])
            torch.cuda.synchronize();timings.append((time.perf_counter()-t)*1000)
            offset=length-lookahead-emitted
            predicted=(segment-vocal)[:,offset:offset+emitted].cpu().numpy()
            if previous is not None:
                mix=np.arange(fade,dtype=np.float32)/fade
                predicted[:,:fade]=previous[:,block:block+fade]*(1-mix)+predicted[:,:fade]*mix
            count=min(block,n-start)
            backing[:,start:start+count]=predicted[:,:count]
            previous=predicted
        result={"model":args.model,"variant":args.variant,"profile":label,"length":length,"block":block,"fade":fade,"reserve":reserve,"lookahead":lookahead,
                "context_ms":length/44.1,"collection_ms":(block+fade+reserve+lookahead)/44.1,"hop_ms":block/44.1,
                "cuda_p50_ms":float(np.median(timings[3:])),"cuda_p95_ms":float(np.percentile(timings[3:],95)),**fixture.scores(backing,music)}
        results.append(result)
        fixture.write(f"{args.model}-{args.variant}-{label}.wav",backing)
        print(json.dumps(result),flush=True)
        (ROOT/f".local/scnet-test/{args.model}-{args.variant}-comparison.json").write_text(json.dumps(results,indent=2))


if __name__ == "__main__": main()
