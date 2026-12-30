# Third-party notices

The unpacked extension includes these local components. See [the bundled licenses](extension/NOTICE.txt).

- [Meta HTDemucs](https://github.com/facebookresearch/demucs) via Demucs 4.0.1. The ONNX export includes both branches of the trained separator with a short context and outputs restricted to vocals.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) WebGPU module and single-threaded supporting WASM runtime. See package-lock.json for versions.
- [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) pitch worklet with the embedded binary extracted for local compilation. A local JavaScript worklet handles restrictive player environments.

PyTorch and Demucs are used by the optional export tooling. Playwright is used for browser testing. Their original licenses apply.
