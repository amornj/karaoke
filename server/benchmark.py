"""Exercise the real model with deterministic test noise, never a song download."""
import argparse
import json
import time

import numpy as np

from .app import LOCAL
from .protocol import FRAMES
from .separator import DemucsSeparator


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    args = parser.parse_args()
    separator = DemucsSeparator(args.device)
    audio = np.random.default_rng(42).normal(0, 0.02, (2, FRAMES)).astype(np.float32)
    timings = []
    for run in range(args.runs):
        started = time.perf_counter()
        result = separator.separate(audio)
        elapsed = (time.perf_counter() - started) * 1000
        assert result.shape == audio.shape and np.isfinite(result).all()
        timings.append(round(elapsed, 1))
        print(f"Window {run + 1}: {elapsed:.1f} ms", flush=True)
    report = {"device": separator.name, "model": "htdemucs", "window_seconds": 4,
              "hop_seconds": 3, "inference_ms": timings, "input": "deterministic noise, not music",
              "keeps_up_after_warmup": max(timings[1:] or timings) < 3000}
    LOCAL.mkdir(exist_ok=True)
    (LOCAL / "benchmark.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if not report["keeps_up_after_warmup"]:
        raise SystemExit("This configuration does not keep up with live playback.")


if __name__ == "__main__":
    main()
