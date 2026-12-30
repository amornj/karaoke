"""Exercise the real model with deterministic test noise, never a song download."""
import argparse
import json
import time

import numpy as np

from .app import LOCAL
from .protocol import STREAM_FRAMES, STREAM_OUTPUT
from .separator import DemucsSeparator


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    args = parser.parse_args()
    separator = DemucsSeparator(args.device)
    audio = np.random.default_rng(42).normal(0, 0.02, (2, STREAM_FRAMES)).astype(np.float32)
    timings = []
    for run in range(args.runs):
        started = time.perf_counter()
        result = separator.separate_stream(audio)
        elapsed = (time.perf_counter() - started) * 1000
        assert result.shape == (2, STREAM_OUTPUT) and np.isfinite(result).all()
        timings.append(round(elapsed, 1))
        print(f"Window {run + 1}: {elapsed:.1f} ms", flush=True)
    report = {"device": separator.name, "model": "htdemucs", "context_seconds": 1,
              "hop_ms": 40, "inference_ms": timings, "input": "deterministic noise, not music",
              "median_ms": round(float(np.median(timings)), 1),
              "p95_ms": round(float(np.percentile(timings, 95)), 1),
              "keeps_up_after_warmup": float(np.percentile(timings, 95)) < 40}
    LOCAL.mkdir(exist_ok=True)
    (LOCAL / "benchmark.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if not report["keeps_up_after_warmup"]:
        raise SystemExit("This configuration does not keep up with live playback.")


if __name__ == "__main__":
    main()
