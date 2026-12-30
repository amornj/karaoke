"""Inference on the official, hash-checked Demucs model; no media downloads."""
import time

import numpy as np
from .protocol import STREAM_FRAMES, STREAM_LOOKAHEAD, STREAM_OUTPUT


class DemucsSeparator:
    def __init__(self, device="cuda"):
        import torch
        from demucs.pretrained import get_model

        if device == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA is unavailable. Run scripts/setup.ps1 or use --device cpu for testing.")
        self.torch = torch
        torch.set_num_threads(4)
        self.device = device
        self.model = get_model("htdemucs").to(device).eval()
        if self.model.samplerate != 44100 or self.model.audio_channels != 2:
            raise RuntimeError("This protocol requires the stereo 44.1 kHz model")
        self.vocals = self.model.sources.index("vocals")
        self.name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU (not recommended for live use)"
        self.last_ms = 0.0
        self.stream_model = self.model.models[0]
        self.stream_ms = []
        # Warm up the short-context kernels before advertising readiness. A cold
        # first CUDA call is much longer than a 100 ms playback deadline.
        probe = np.random.default_rng(42).normal(0, 0.01, (2, STREAM_FRAMES)).astype(np.float32)
        for _ in range(5):
            started = time.perf_counter()
            self.separate_stream(probe)
            self.stream_ms.append((time.perf_counter() - started) * 1000)

    def separate_stream(self, audio: np.ndarray) -> np.ndarray:
        torch = self.torch
        self.stream_model.use_train_segment = False
        end = STREAM_FRAMES - STREAM_LOOKAHEAD
        start = end - STREAM_OUTPUT
        mixture = torch.from_numpy(audio.copy()).to(self.device)
        reference = mixture.mean(0)
        mean, std = reference.mean(), reference.std()
        if std.item() < 1e-7:
            return audio[:, start:end].copy()
        with torch.inference_mode():
            estimates = self.stream_model(((mixture - mean) / std)[None])[0]
            vocal = estimates[self.vocals, :, start:end] * std + mean
            return (mixture[:, start:end] - vocal).float().cpu().numpy()

    def separate(self, audio: np.ndarray) -> np.ndarray:
        from demucs.apply import apply_model

        torch = self.torch
        self.stream_model.use_train_segment = True
        started = time.perf_counter()
        # The official Demucs normalization is shared by all stems.
        mixture = torch.from_numpy(audio.copy()).to(self.device)
        reference = mixture.mean(0)
        mean = reference.mean()
        std = reference.std()
        if std.item() < 1e-7:
            return audio.copy()
        normalized = (mixture - mean) / std
        with torch.inference_mode():
            estimates = apply_model(
                self.model, normalized[None], device=self.device,
                shifts=0, split=True, overlap=0.25, progress=False,
            )[0]
            # Remove the estimated vocal from the original mix. This preserves
            # transients that would be lost by summing the other three stems.
            vocal = estimates[self.vocals] * std + mean
            result = (mixture - vocal).float().cpu().numpy()
        self.last_ms = (time.perf_counter() - started) * 1000
        return result
