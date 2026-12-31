"""Export the author's normal SCNet checkpoint, without changing its trained layers.

The model's rectangular, normalized STFT stays outside ONNX. Fourier feature
conversion is expressed as fixed real matrix products for browser backends.
Source: https://github.com/starrytong/SCNet (MIT).
"""
import argparse
import hashlib
import math
from pathlib import Path
import sys

import numpy as np
import onnx
import torch
import yaml

ROOT = Path(__file__).resolve().parents[1]


def load_model():
    sys.path.insert(0, str(ROOT / ".local/SCNet"))
    from scnet.SCNet import SCNet
    config = yaml.safe_load((ROOT / ".local/SCNet/conf/config.yaml").read_text())["model"]
    model = SCNet(**config).eval()
    checkpoint = ROOT / ".local/models/scnet-checkpoint.th"
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)["best_state"]
    model.load_state_dict(state, strict=True)
    return model


class Fourier(torch.nn.Module):
    def __init__(self, frames, inverse):
        super().__init__()
        self.inverse = inverse
        phase = 2 * math.pi * torch.arange(frames // 2 + 1, dtype=torch.float64)[:, None] * torch.arange(frames, dtype=torch.float64)[None] / frames
        cosine, sine = phase.cos(), -phase.sin()
        if inverse:
            scale = torch.full((frames // 2 + 1, 1), 2.0, dtype=torch.float64)
            scale[0] = scale[-1] = 1
            cosine, sine = scale * cosine, scale * sine
        else:
            cosine, sine = cosine.T, sine.T
        self.register_buffer("cosine", (cosine / math.sqrt(frames)).float())
        self.register_buffer("sine", (sine / math.sqrt(frames)).float())

    def forward(self, x):
        if self.inverse:
            real, imag = x.chunk(2, dim=1)
            return real @ self.cosine + imag @ self.sine
        return torch.cat((x @ self.cosine, x @ self.sine), dim=1)


class SpectralSCNet(torch.nn.Module):
    def __init__(self, model, frames):
        super().__init__()
        self.model = model
        self.model.separation_net.feature_conversion = torch.nn.ModuleList([
            Fourier(frames, index % 2 == 1) for index in range(model.separation_net.num_layers)
        ])

    def forward(self, spectrum):
        mean = spectrum.mean((1, 2, 3), keepdim=True)
        std = spectrum.std((1, 2, 3), keepdim=True)
        x = (spectrum - mean) / (std + 1e-5)
        saved = []
        for encoder in self.model.encoder:
            x, skip, lengths, originals = encoder(x)
            saved.append((skip, lengths, originals))
        x = self.model.separation_net(x)
        for fusion, upsample in self.model.decoder:
            skip, lengths, originals = saved.pop()
            x = upsample(fusion(x, skip), lengths, originals)
        return x[:, 12:16] * std + mean


class BrowserLSTM(torch.nn.Module):
    """Identical bidirectional LSTM equations, expressed as WebGPU-supported ops."""
    def __init__(self, original):
        super().__init__()
        weights, recurrent, bias = [], [], []
        for suffix in ("", "_reverse"):
            weights.append(getattr(original, "weight_ih_l0" + suffix).detach().T)
            recurrent.append(getattr(original, "weight_hh_l0" + suffix).detach().T)
            bias.append((getattr(original, "bias_ih_l0" + suffix) + getattr(original, "bias_hh_l0" + suffix)).detach())
        self.register_buffer("weight", torch.stack(weights)[:, None])
        self.register_buffer("recurrent", torch.stack(recurrent))
        self.register_buffer("bias", torch.stack(bias)[:, None])
        self.hidden = original.hidden_size

    def forward(self, x):
        paired = torch.stack((x, x.flip(1)))
        projection = paired @ self.weight
        hidden = torch.zeros((2, x.shape[0], self.hidden), dtype=x.dtype, device=x.device)
        cell = torch.zeros_like(hidden)
        forward, backward = [], []
        for step in range(x.shape[1]):
            gates = projection[:, :, step] + hidden @ self.recurrent + self.bias
            input_gate, forget_gate, candidate, output_gate = gates.chunk(4, dim=-1)
            cell = forget_gate.sigmoid() * cell + input_gate.sigmoid() * candidate.tanh()
            hidden = output_gate.sigmoid() * cell.tanh()
            forward.append(hidden[0])
            backward.append(hidden[1])
        output = torch.cat((torch.stack(forward, dim=1), torch.stack(backward[::-1], dim=1)), dim=-1)
        return output, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frames", type=int, default=16)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--unroll", action="store_true")
    args = parser.parse_args()
    assert args.frames >= 4 and args.frames % 2 == 0
    torch.set_num_threads(4)
    torch.manual_seed(42)
    model = load_model()
    core = SpectralSCNet(model, args.frames).eval()
    output = args.output or ROOT / f".local/scnet-{args.frames}{'-gpu' if args.unroll else ''}.onnx"
    spectrum = torch.randn(1, 4, 2049, args.frames) * .03
    with torch.inference_mode():
        reference = core(spectrum).numpy()
        if args.unroll:
            for block in model.separation_net.dp_modules:
                block.lstm_layers = torch.nn.ModuleList(BrowserLSTM(layer) for layer in block.lstm_layers)
            actual = core(spectrum).numpy()
            print("Unrolled LSTM parity RMS:", float(np.sqrt(np.mean((actual-reference)**2))), flush=True)
        torch.onnx.export(core, (spectrum,), output, input_names=["spectrum"], output_names=["vocals"], opset_version=17, dynamo=False)
    from onnxsim import simplify
    graph, verified = simplify(str(output))
    if not verified:
        raise RuntimeError("SCNet simplification parity failed")
    onnx.checker.check_model(graph)
    onnx.save(graph, output)
    spectrum.numpy().tofile(output.with_suffix(".input.f32"))
    reference.tofile(output.with_suffix(".reference.f32"))
    from collections import Counter
    print({"output": str(output), "bytes": output.stat().st_size, "nodes": dict(Counter(n.op_type for n in graph.graph.node)), "checkpoint_sha256": hashlib.sha256((ROOT / ".local/models/scnet-checkpoint.th").read_bytes()).hexdigest()}, flush=True)


if __name__ == "__main__":
    main()
