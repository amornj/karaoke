"""Split the verified RoFormer ONNX into regular Git files below 100 MiB."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,default=ROOT/".local/roformer-bundle")
    parser.add_argument("--frames",type=int,default=70)
    args=parser.parse_args()
    source=ROOT/f".local/roformer-{args.frames}.onnx"
    args.output.mkdir(parents=True,exist_ok=True)
    parts=[]
    whole=hashlib.sha256()
    with source.open("rb") as reader:
        while block:=reader.read(80*1024*1024):
            whole.update(block)
            name=f"vocal-model-{len(parts):02d}.bin"
            (args.output/name).write_bytes(block)
            parts.append({"file":name,"bytes":len(block),"sha256":hashlib.sha256(block).hexdigest()})
    metadata={"format":1,"name":"Mel-Band RoFormer","version":"KimberleyJSN, short-context ONNX fp16 storage",
              "sampleRate":44100,"frames":args.frames,"length":(args.frames-1)*441,"bytes":source.stat().st_size,"sha256":whole.hexdigest(),
              "checkpointSha256":"87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e",
              "source":"https://huggingface.co/KimberleyJSN/melbandroformer","license":"MIT","parts":parts}
    (args.output/"model.json").write_text(json.dumps(metadata,indent=2)+"\n")
    print(json.dumps({"directory":str(args.output),"bytes":metadata["bytes"],"parts":len(parts),"sha256":metadata["sha256"]}),flush=True)


if __name__ == "__main__": main()
