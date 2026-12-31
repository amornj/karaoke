"""Fetch pinned code and trained weights for the local model comparison."""
import argparse
import hashlib
from pathlib import Path
import urllib.request

ROOT=Path(__file__).resolve().parents[1]
SCNET="https://raw.githubusercontent.com/starrytong/SCNet/5d95bf96b19c3eede63248d171efeca8e3abb948/"
ROFORMER="https://raw.githubusercontent.com/ZFTurbo/Music-Source-Separation-Training/84b1eac0887756b4f1a9d7a1ff49105939749ed2/"
EXPORTER="https://raw.githubusercontent.com/audiojs/neural/f52be6319d02ae8a0a96682941fe08eecac8f1b9/"


def fetch(url,path,sha=None):
    path.parent.mkdir(parents=True,exist_ok=True)
    if not path.exists():
        print("Fetching",path.name,flush=True)
        partial=path.with_name(path.name+".part")
        urllib.request.urlretrieve(url,partial)
        partial.replace(path)
    if sha and hashlib.sha256(path.read_bytes()).hexdigest()!=sha:
        raise ValueError(f"Unexpected checkpoint/source checksum: {path}")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model",choices=["scnet","roformer","all"],default="all")
    args=parser.parse_args()
    if args.model in ("scnet","all"):
        for name in ("scnet/SCNet.py","scnet/separation.py","scnet/__init__.py","conf/config.yaml"):
            fetch(SCNET+name,ROOT/".local/SCNet"/name)
        fetch("https://drive.usercontent.google.com/download?id=1CdEIIqsoRfHn1SJ7rccPfyYioW3BlXcW&export=download&confirm=t",
              ROOT/".local/models/scnet-checkpoint.th","f8aff3bc8dd816aad392800d9d69519add719a2fbd22550af6f8cb2138d25ff5")
    if args.model in ("roformer","all"):
        cache=ROOT/".local/roformer"
        fetch(EXPORTER+"packages/neural-separate/scripts/export-roformer.py",cache/"export-roformer.py",
              "7569d70e8338da4c2d1d8e0eb199281c861f478bd8547a5e15429e39110013d8")
        fetch(EXPORTER+"LICENSE",cache/"EXPORTER-LICENSE")
        package=cache/"roformer_code/models/bs_roformer"
        package.mkdir(parents=True,exist_ok=True)
        (package/"__init__.py").touch()
        (package.parent/"__init__.py").touch()
        for name in ("mel_band_roformer.py","bs_roformer.py","attend.py"):
            fetch(ROFORMER+"models/bs_roformer/"+name,package/name)
        fetch(ROFORMER+"configs/KimberleyJensen/config_vocals_mel_band_roformer_kj.yaml",cache/"config_vocals_mel_band_roformer_kj.yaml")
        fetch("https://huggingface.co/KimberleyJSN/melbandroformer/resolve/ac9b0614ab3cd7f77219e18ba494dfd93956c348/MelBandRoformer.ckpt",
              cache/"MelBandRoformer.ckpt","87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e")


if __name__ == "__main__": main()
