"""Export a short-window Mel-Band RoFormer with its original trained weights.

Uses audiojs/neural's MIT GPU algebra rewrite, cached under .local/roformer.
The source model/config are pinned by that exporter. No music is downloaded.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnx
from onnx import helper, numpy_helper, TensorProto
import torch

ROOT = Path(__file__).resolve().parents[1]


def load_exporter():
    file = ROOT / ".local/roformer/export-roformer.py"
    spec = importlib.util.spec_from_file_location("audiojs_roformer_export", file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frames", type=int, default=38)
    args = parser.parse_args()
    torch.set_num_threads(4)
    torch.manual_seed(42)
    exporter = load_exporter()
    model, _ = exporter.load(ROOT / ".local/roformer")
    core = exporter.Core.build(model, args.frames)
    length = (args.frames-1)*441
    fixture_path=ROOT/"scripts/evaluate-scnet.py"
    fixture_spec=importlib.util.spec_from_file_location("reference_fixture",fixture_path)
    fixture=importlib.util.module_from_spec(fixture_spec)
    fixture_spec.loader.exec_module(fixture)
    music,speech=fixture.read("instrumental.wav"),fixture.read("speech.wav")
    music*=.08/np.sqrt(np.mean(music**2))
    speech*=.08/np.sqrt(np.mean(speech**2))
    audio=torch.from_numpy((music+speech)[:,88200:88200+length].copy())[None]
    with torch.inference_mode():
        spectrum = exporter.stft(model,audio)
        reference = core(spectrum)
        original = model(audio)
        rebuilt = exporter.istft(model,reference,length)[:,0]
        error=(rebuilt-original).square().mean()
        parity = float(10*torch.log10(original.square().mean()/error))
        if parity < 65: raise RuntimeError(f"GPU rewrite differs from original: {parity} dB")
        print("GPU rewrite vs original PyTorch waveform SNR:",parity,flush=True)
        path = ROOT / f".local/roformer-{args.frames}.onnx"
        torch.onnx.export(core,(spectrum,),path,input_names=["spectrum"],output_names=["vocals"],opset_version=17,dynamo=False)
    graph=onnx.load(path)
    casts=[]
    for tensor in graph.graph.initializer:
        if tensor.data_type != TensorProto.FLOAT or len(tensor.raw_data)<4096: continue
        name=tensor.name
        values=numpy_helper.to_array(tensor).astype(np.float16)
        if not np.isfinite(values).all(): raise ValueError(name)
        tensor.CopyFrom(numpy_helper.from_array(values,name+".half"))
        casts.append(helper.make_node("Cast",[tensor.name],[name],to=TensorProto.FLOAT))
    nodes=list(graph.graph.node)
    del graph.graph.node[:]
    graph.graph.node.extend(casts+nodes)
    onnx.checker.check_model(graph)
    onnx.save(graph,path)
    spectrum.numpy().tofile(path.with_suffix(".input.f32"))
    reference.numpy().tofile(path.with_suffix(".reference.f32"))
    audio.numpy().tofile(path.with_suffix(".audio.f32"))
    (audio-original)[0,:,length-7056:length-882].T.contiguous().numpy().tofile(path.with_suffix(".backing.f32"))
    metadata={"model":"Mel-Band RoFormer (Kimberley Jensen)","frames":args.frames,"length":length,"input_shape":list(spectrum.shape),"output_shape":list(reference.shape),"waveform_parity_snr_db":parity,"checkpoint_sha256":hashlib.sha256((ROOT/".local/roformer/MelBandRoformer.ckpt").read_bytes()).hexdigest()}
    path.with_suffix(".json").write_text(json.dumps(metadata,indent=2))
    print(json.dumps({**metadata,"bytes":path.stat().st_size}),flush=True)


if __name__ == "__main__": main()
