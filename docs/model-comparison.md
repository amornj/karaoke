# RTX 5070 Ti model comparison

**Selected: Mel-Band RoFormer**, Kimberley Jensen's MIT-licensed checkpoint. Toolbar and popup behavior remain unchanged. Wave-U-Net and HS-TasNet were not tested.

## WebGPU performance

Sequential preliminary measurements in Playwright Chromium, ONNX Runtime Web 1.24.3, 40 warmed runs per row:

| Model / context | Median ms | p95 ms | Scope |
|---|---:|---:|---|
| Previous HTDemucs / 371.5 ms | 83.7 | 98.3 | FFT, network, readback, reconstruction |
| Mel-Band RoFormer / 690 ms | 67.2 | 82.8 | FFT, network, readback, reconstruction |
| Mel-Band RoFormer / 690 ms | 45.4 | 58.2 | Network and readback only |
| SCNet / 696.6 ms | 405.5 | 418.5 | Network and readback only |

Standard SCNet ONNX LSTMs fall back to CPU. Our GPU export expands the same trained bidirectional LSTM equations into supported operations. Numerical parity passes, but its sequential operations are too slow for our live hop budget. This result describes our conversion, not every SCNet implementation or CUDA. The normal checkpoint contains 10,578,768 tensor parameters; the selected RoFormer contains 228,202,852 model parameters. Size alone did not predict browser speed.

The RoFormer graph uses audiojs/neural's GPU export rewrite. Its trained network is retained, large kernels are stored as float16, and inference computes in float32. The bundled model is 463,055,274 bytes in six verified parts.

## Controlled quality

Each condition uses the same first 12 seconds of the included original generated instrumental and dry speech: **one synthetic voice/backing fixture with three variants**, not three songs or a singing benchmark. The centered sources have RMS 0.08 each. Other variants pan/add echoes to the voice or reduce its level.

Scores are fixed-gain accompaniment SNR against the known instrumental, dB; higher is better. They jointly penalize vocal leakage and instrumental distortion. They are not BSSEval SDR and cannot be compared numerically to papers' SDR tables.

| Condition | Previous HTDemucs | Selected RoFormer | SCNet, 0.7 s |
|---|---:|---:|---:|
| Centered dry speech | 12.04 | 16.09 | 16.72 |
| Off-center voice with echoes | 10.59 | 15.05 | Not measured |
| Quieter voice | 17.49 | 19.58 | Not measured |

The worst evaluated second of the centered mixture improved from 6.90 to 11.23 dB with RoFormer. SCNet is competitive on this quality fixture but misses the browser performance requirement.

The 0.4.0–0.4.2 RoFormer profile uses 30,429 context samples, a 4,410-sample hop, 882-sample crossfade, 882-sample reserve and 882 samples of right context. The quality comparison above uses those same extraction boundaries. Offline quality scores use PyTorch; the packaged browser model's full-path output on a non-silent speech/music window matches PyTorch with RMS error 0.00001265. A subsequent silent input produces exactly zero output.

Version 0.4.3 keeps that fast profile and adds a 22,050-sample hop for slower GPUs, with the same model/input shape and precision. Selection uses warmed processing measurements; fast hardware keeps the 351 ms floor and the efficient profile uses a 1,501 ms floor. The efficient extraction improved the three controlled quality fixtures and matched an independent PyTorch waveform reference with RMS error 0.00001019. See [adaptive-profile measurements](adaptive-streaming.json), including the limits of the simulated slow-GPU tests. A real Intel/Radeon Mac was not benchmarked here.

## Streaming result in 0.4.0

The previous HTDemucs startup selected 302 ms in the matched native-video/effects test and completed 200 windows with zero late results. RoFormer at a forced 232 ms failed with 53/200 late windows. One 255 ms trial had 1/200 late; the final bundled model completed 200 windows at 255 ms with **zero late windows, missing samples or attenuated-coverage samples**. Another run selected 287 ms under higher load and also completed 200 windows with zero late results or coverage gaps.

The 255 ms run decoded 799 native video frames and dropped eight using a 30 fps local test pattern. Video/captions remain native. Tests passed same-player track changes, player replacement, full document navigation, separate-tab isolation, pitch/EQ/reverb/chorus, explicit Stop and Stop during startup.

Version 0.4.0 automatically chose a fixed buffer with a 255 ms floor and additional margin. Later background-tab tests exposed gaps at that setting. **Version 0.4.1 hosts the worker in an offscreen document and raises the floor to 351 ms**, the shortest tested buffer with full coverage when replaying the failing tab-transition trace. The live 351 ms build passed three real tab switches. See [background measurements](background-playback.json). **100 ms was not achieved.** Device, pitch and Cast latency are additional. Real singing, other voices/genres, long listening sessions and a physical TV were not evaluated here.

## Reproduce

Install CUDA Torch/Torchaudio and `scripts/model-requirements.txt`, then:

```powershell
python scripts/prepare-models.py
python scripts/export-scnet.py --frames 32 --unroll
python scripts/export-roformer.py --frames 70
python scripts/compare-models.py --model htdemucs --profiles shipped
python scripts/compare-models.py --model scnet
python scripts/compare-models.py --model roformer --profiles live-0.7s
python scripts/compare-models.py --model roformer --profiles live-0.7s --variant offcenter
python scripts/compare-models.py --model roformer --profiles live-0.7s --variant quiet
$env:MODEL_BASENAME = 'roformer-70'
$env:SCNET_FRAMES = '70'
$env:BINS = '1025'
$env:RUNS = '40'
node scripts/benchmark-scnet.mjs
```

`prepare-roformer.mjs` makes an ignored candidate build; `DELAY_SAMPLES` forces an experimental buffer and `EXTENSION_SOURCE` selects the candidate for `browser-smoke.mjs`. The shipped build uses automatic timing. Raw measurements are in [model-comparison.json](model-comparison.json).

Sources: [SCNet](https://github.com/starrytong/SCNet), [RoFormer checkpoint](https://huggingface.co/KimberleyJSN/melbandroformer), [ZFTurbo](https://github.com/ZFTurbo/Music-Source-Separation-Training), [audiojs export rewrite](https://github.com/audiojs/neural/blob/f52be6319d02ae8a0a96682941fe08eecac8f1b9/packages/neural-separate/scripts/export-roformer.py), [HTDemucs](https://github.com/facebookresearch/demucs).
