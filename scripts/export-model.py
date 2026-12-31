"""Export pretrained HTDemucs vocal branch. Run once at build time."""
import os
from pathlib import Path
import torch

root = Path(__file__).resolve().parents[1]
os.environ.setdefault("TORCH_HOME", str(root / ".local/models"))
from demucs.pretrained import get_model

class BrowserDemucs(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.net = get_model("htdemucs").models[0].eval()
        self.net.use_train_segment = False
        self.vocal = self.net.sources.index("vocals")

    def forward(self, audio, spectrum):
        # Keep complex transforms outside ONNX. Both neural branches are retained.
        self.net._spec = lambda _: spectrum
        self.net._magnitude = lambda z: z
        self.net._mask = lambda _, estimates: estimates
        def capture(estimates, length):
            self.spectral = estimates[:, self.vocal]
            return 0
        self.net._ispec = capture
        time = self.net(audio)[:, self.vocal]
        return time, self.spectral

if __name__ == "__main__":
    (root / ".local").mkdir(exist_ok=True)
    torch.set_num_threads(4)
    torch.manual_seed(42)
    model = BrowserDemucs().eval()
    args = torch.randn(1,2,16384), torch.randn(1,4,2048,16)
    torch.onnx.export(model, args, str(root / ".local/export.onnx"), input_names=["audio","spectrum"],
                      output_names=["wave","spec"], opset_version=17, dynamo=False)


    import onnx
    from onnxsim import simplify
    graph, verified = simplify(str(root / ".local/export.onnx"))
    if not verified:
        raise ValueError("ONNX simplification failed verification")
    import numpy as np
    from onnx import numpy_helper, helper, TensorProto
    casts = []
    # Store large kernels in half precision. Restore float32 before inference
    # to keep CPU fallback operators and normalization numerically compatible.
    for tensor in graph.graph.initializer:
        if tensor.data_type != TensorProto.FLOAT or len(tensor.raw_data) < 4096:
            continue
        name = tensor.name
        half = numpy_helper.to_array(tensor).astype(np.float16)
        assert np.isfinite(half).all()
        tensor.CopyFrom(numpy_helper.from_array(half, name + ".half"))
        casts.append(helper.make_node("Cast", [tensor.name], [name], to=TensorProto.FLOAT))
    original = list(graph.graph.node)
    del graph.graph.node[:]
    graph.graph.node.extend(casts + original)
    onnx.checker.check_model(graph)
    onnx.save(graph, root / ".local/htdemucs-vocals.onnx")
    # Optional parity fixtures for COMPARE_REFERENCE=1 in the browser test.
    ref = get_model("htdemucs").models[0].eval()
    ref.use_train_segment = False
    test = torch.randn(1,2,16384)*0.03
    with torch.inference_mode():
        backing = test - ref(test)[:,ref.sources.index("vocals")]
    test.numpy().tofile(root / ".local/input.f32")
    backing[0,:,9216:16384].T.contiguous().numpy().tofile(root / ".local/ref.f32")
