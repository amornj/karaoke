# Local Karaoke

A Chrome Manifest V3 extension that removes vocals from currently playing browser audio using **Demucs on your own NVIDIA GPU**. No cloud inference, audio uploads to external services, account, subscription, YouTube downloader, or exported song files. Includes a local-file player at <http://127.0.0.1:8765/demo>.

This version uses a small Python/CUDA companion service rather than WebGPU inside Chrome. The audio is rendered back **inside the original media tab**, which is necessary for tab mirroring to have a chance of carrying the processed sound to a TV.

## Get started on Windows

You need Chrome 116+, Python **3.12**, and an NVIDIA driver compatible with the pinned CUDA 12.8 PyTorch wheels. Setup is designed for an RTX 5070 Ti. You do not need to install the full CUDA toolkit separately.

```powershell
git clone https://github.com/amornj/karaoke.git
cd karaoke
powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

The first setup downloads about 2.7 GB of PyTorch plus dependencies and the official ~80 MB `htdemucs` checkpoint. Everything is installed under `.venv` and `.local` in this project, apart from the package manager's usual download cache. The model stays cached for offline inference. Setup runs an actual GPU benchmark using test noise.

If Python 3.12 is not registered with `py`, supply its path:

```powershell
.\scripts\setup.ps1 -Python 'C:\path\to\Python312\python.exe'
```

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select this repository's **extension** folder.
2. Pin **Local Karaoke** in Chrome's Extensions menu.
3. Copy the pairing token from the server terminal into the extension and click **Connect**. The same token is saved in `.local/token.txt`.
4. Start your chosen video on `https://www.youtube.com`, open the extension, and click **Remove vocals in this tab**. For local media, use the demo page and select a file you have permission to process.
5. Wait for the playback buffer, initially **8 seconds**. The on-page badge shows whether processing is active. Click it or **Restore original audio** to stop.

Leave the local server terminal open while using the extension. Stop the server with Ctrl+C. The token is local configuration; do not publish it.

## Casting to a TV

Use Chrome's menu → **Cast** / **Cast, save and share** → **Sources → Cast tab**. Keep Chrome in **tab mirroring** mode. Do not use the Cast button inside YouTube: the TV may play its own original stream, bypassing all PC processing. Chrome can also automatically promote a mirrored YouTube tab to direct media casting; decline playback optimization when offered. If your Chrome/TV combination cannot stay in mirroring mode, this extension cannot force it.

The optional **Delay video to match audio** covers the video with a locally buffered preview at up to **640 × 360 / 10 fps**. Embedded lyrics in the video are delayed with it. Browser-rendered YouTube subtitles, player controls, and other page elements are not delayed. Turn the preview off for full original video quality, with audio then lagging by the selected buffer. This is a latency/quality tradeoff, not frame-accurate AV synchronization.

TV/Chromecast hardware validation must be performed on your actual receiver. The included automated tests do not establish casting compatibility. Chrome cannot be forced by an extension to route processed audio through a receiver's own YouTube app.

## How it works

```text
Playing media element in the tab
  → Web Audio / AudioWorklet (44.1 kHz stereo)
  → overlapping 4-second PCM16 windows, one every 3 seconds
  → isolated extension relay + service worker
  → authenticated HTTP on 127.0.0.1:8765
  → CUDA htdemucs vocal estimate
  → original mix minus estimated vocal
  → overlap-add playback in that same tab
```

The model sees audio already decoded by the browser. This project does not fetch media URLs, download songs, or bypass a site's playback restrictions. Protected/DRM media and media players that block Web Audio extraction are unsupported. This is not a guarantee that every YouTube video/player revision will work.

Seek, pause, playback speed changes, and buffering flush queued audio and restart the delay so old windows cannot replay after a seek. Full page navigation or YouTube SPA navigation stops processing; enable it again for the next video. One inference call runs at a time. If the model misses playback deadlines or the local service fails, the page reports the error and restores original audio.

**Vocal removal** blends the separated result with a time-aligned original. 100% removes the estimated vocal, while 0% plays the buffered original. Change settings and press **Remove vocals** again to apply them. Vocals, reverb and instruments sometimes overlap: separation can leave residual vocals or remove some instrumentation. A dedicated GPU improves speed, not the underlying model's separation accuracy.

## Transpose Live and WebGPU

[Transpose Live's official listing](https://chromewebstore.google.com/detail/transpose-live-real-time/kieeaonfgnemfoimiiighmmajeihggcj) says its AI vocal removal runs locally during playback and requires compatible WebGPU acceleration. WebGPU lets Chrome dispatch model computation to the graphics processor. Its exact model, weights, buffering and internal routing are not disclosed in that listing, so this project does not claim to reproduce them. A dedicated NVIDIA card is not a universal requirement for WebGPU, but it gives considerably more compute headroom. This implementation deliberately uses CUDA through a companion service.

The model is Meta's [Hybrid Transformer Demucs](https://github.com/facebookresearch/demucs), pinned to `demucs==4.0.1`. The [PyTorch 2.7 announcement](https://pytorch.org/blog/pytorch-2-7/) documents the introduction of Blackwell support with CUDA 12.8; this project pins newer `torch==2.10.0` and `torchaudio==2.10.0` CUDA 12.8 wheels that were tested on this computer. Chrome's [Web Audio documentation](https://developer.chrome.com/blog/audio-worklet) explains the real-time worklet side. Google's [casting documentation](https://support.google.com/googlecast/answer/6375059) distinguishes tab casting from optimized direct playback.

## Verification

Measured on the development PC: **RTX 5070 Ti, 16 GB**, PyTorch 2.10.0+cu128. A deterministic four-second stereo noise window took **708 ms on the first inference** and **82–83 ms after warmup**, versus a three-second input hop. This verifies speed, shapes and numerical correctness; it is not an evaluation of separation quality on songs. `server.benchmark` writes your own results to `.local/benchmark.json`.

```powershell
.venv\Scripts\python.exe -m server.benchmark --runs 3
.venv\Scripts\python.exe -m pytest -q
npm ci
npm test
npm run check
# Optional browser integration test; keep scripts/start.ps1 running:
npx playwright install chromium
npm run test:browser
# Optional preview + pause/resume test, with restrictive page CSP:
$env:STRICT_CSP = '1'
$env:VIDEO_TEST = '1'
npm run test:browser
```

Tests cover PCM framing, stereo overlap-add and ring wraps, delayed blend alignment, missed deadlines, reset/bypass, token authentication, origin restrictions, input limits, and concurrent inference exclusion. The browser test loads the actual unpacked extension into a fresh Chromium profile and processes local test noise through the real model. Both the audio/seek path and the optional video-preview/pause/resume path have passed with restrictive page CSP. No external songs are used. The GitHub Actions workflow runs the unit/API checks without a GPU or model download.

To build a distributable ZIP, run `powershell -ExecutionPolicy Bypass -File .\scripts\package.ps1`. Unzip it before loading it as an unpacked extension. A ZIP is not a signed Chrome Web Store release.

## Local service details

- Binds to `127.0.0.1` only; not accessible from other devices on your LAN.
- Requires a random pairing bearer token for health and inference requests.
- Token lives in isolated extension storage and the ignored `.local/token.txt`, never in the page's main JavaScript world.
- Accepts extension origins, enforces fixed sample format and bounded request bodies, and rejects overlapping inference requests.
- Audio remains in memory. No song history, telemetry or audio files are written.
- Extension requests `activeTab`, `scripting`, `storage`, and access to `http://127.0.0.1:8765/*`. YouTube is accessed only after you invoke the extension.
- CPU mode (`.\scripts\start.ps1 -Cpu`) is available for diagnostics; continuous playback requires a benchmark fast enough to stay below the three-second hop.

## License

This project's code is MIT licensed. Demucs and other dependencies retain their own licenses; see [THIRD_PARTY.md](THIRD_PARTY.md). Model weights are fetched from the official Demucs distribution on first use, never committed to this repository.
