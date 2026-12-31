# Third-party notices

The unpacked extension includes these local components. See [the bundled licenses](extension/NOTICE.txt).

- [Mel-Band RoFormer](https://huggingface.co/KimberleyJSN/melbandroformer), Kimberley Jensen's MIT-licensed vocal checkpoint. Model code by Phil Wang and Roman Solovyev ([ZFTurbo](https://github.com/ZFTurbo/Music-Source-Separation-Training)), with [audiojs/neural's MIT GPU export rewrite](https://github.com/audiojs/neural), short context and half-precision weight storage. All model parts are bundled.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) WebGPU module and single-threaded supporting WASM runtime. See package-lock.json for versions.
- [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) pitch worklet with the embedded binary extracted for local compilation. A local JavaScript worklet handles restrictive player environments.

PyTorch, [Meta HTDemucs](https://github.com/facebookresearch/demucs) and [SCNet](https://github.com/starrytong/SCNet) are used by optional comparison tooling. The old HTDemucs weights are no longer bundled. The audiojs exporter license is retained in `scripts/roformer-export-license.txt`. Playwright is used for browser testing. Their original licenses apply.
