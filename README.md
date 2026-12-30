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
5. Audio timing and video synchronization are automatic. The engine starts with a **100 ms target buffer** and adds headroom in 50 ms steps, up to 500 ms, if the browser misses a deadline. Use **Restore original audio** to stop. Status stays in the extension popup; no badge or buffering text covers YouTube.

**Updating from 0.1:** restart `scripts/start.ps1`, click **Reload** for Local Karaoke in `chrome://extensions`, then refresh the YouTube tab to replace the previously injected audio/video code. Old buffer and video-delay settings are ignored. The pairing button says **Connected** once the engine is ready.

Leave the local server terminal open while using the extension. Stop the server with Ctrl+C. The token is local configuration; do not publish it.

## Casting to a TV

Use Chrome's menu → **Cast** / **Cast, save and share** → **Sources → Cast tab**. Keep Chrome in **tab mirroring** mode. Do not use the Cast button inside YouTube: the TV may play its own original stream, bypassing all PC processing. Chrome can also automatically promote a mirrored YouTube tab to direct media casting; decline playback optimization when offered. If your Chrome/TV combination cannot stay in mirroring mode, this extension cannot force it.

Video synchronization follows the source's frame callbacks, up to the browser display rate, rather than the old 10 fps timer. During the short audio startup, the current picture is held; the extension does not show a black buffering screen. The delayed canvas is placed inside the video's container, beneath YouTube's captions and player controls. Capture resolution is at most 1080p, with a 96 MB frame-storage budget that can reduce resolution for longer buffers. Browser-generated subtitles are kept visible but are not retimed; embedded lyrics move with the delayed video.

The target buffer is the extension's audio scheduling delay, not a promise of 100 ms from source to TV. Browser audio devices and Cast add their own latency. The engine automatically increases its buffer when needed; there are no timing controls to configure.

TV/Chromecast hardware validation must be performed on your actual receiver. The included automated tests do not establish casting compatibility. Chrome cannot be forced by an extension to route processed audio through a receiver's own YouTube app.

## How it works

```text
Playing media element in the tab
  → Web Audio / AudioWorklet (44.1 kHz stereo)
  → incremental stereo PCM16, 40 ms of new audio per request
  → isolated extension relay + service worker
  → authenticated HTTP on 127.0.0.1:8765
  → rolling 1-second context + CUDA htdemucs vocal estimate
  → original mix minus estimated vocal
  → overlap-add playback in that same tab
```

The model sees audio already decoded by the browser. This project does not fetch media URLs, download songs, or bypass a site's playback restrictions. Protected/DRM media and media players that block Web Audio extraction are unsupported. This is not a guarantee that every YouTube video/player revision will work.

Each request adds only new audio to a bounded server-side session. The model processes one second of past/current context and returns the newly needed 50 ms, including a 10 ms crossfade and 10 ms lookahead. The first request captures 60 ms. CUDA kernels are warmed up before the service reports ready. This avoids the previous four-second startup collection and repeatedly transferring an entire context window through Chrome messaging.

Seek, pause, playback speed changes, and buffering flush queued audio and start a new session, so old windows cannot replay after a seek. Full page navigation or YouTube SPA navigation stops processing; enable it again for the next video. One inference call runs at a time. Missed deadlines increase headroom automatically; persistent overload or a disconnected local service restores original audio and reports the error in the popup.

Demucs was trained for offline separation with more future context. This short-context mode trades some separation quality for low latency; numerical and browser tests do not prove equal quality to offline Demucs or Transpose Live. It may leave more vocal/reverb residue or boundary artifacts. No song-level quality benchmark is claimed.

**Vocal removal** blends the separated result with a time-aligned original. 100% removes the estimated vocal, while 0% plays the buffered original. Change settings and press **Remove vocals** again to apply them. Vocals, reverb and instruments sometimes overlap: separation can leave residual vocals or remove some instrumentation. A dedicated GPU improves speed, not the underlying model's separation accuracy.

## Transpose Live and WebGPU

[Transpose Live's official listing](https://chromewebstore.google.com/detail/transpose-live-real-time/kieeaonfgnemfoimiiighmmajeihggcj) says its AI vocal removal runs locally during playback and requires compatible WebGPU acceleration. WebGPU lets Chrome dispatch model computation to the graphics processor. Its exact model, weights, buffering and internal routing are not disclosed in that listing, so this project does not claim to reproduce them. A dedicated NVIDIA card is not a universal requirement for WebGPU, but it gives considerably more compute headroom. This implementation deliberately uses CUDA through a companion service.

The model is Meta's [Hybrid Transformer Demucs](https://github.com/facebookresearch/demucs), pinned to `demucs==4.0.1`. The [PyTorch 2.7 announcement](https://pytorch.org/blog/pytorch-2-7/) documents the introduction of Blackwell support with CUDA 12.8; this project pins newer `torch==2.10.0` and `torchaudio==2.10.0` CUDA 12.8 wheels that were tested on this computer. Chrome's [Web Audio documentation](https://developer.chrome.com/blog/audio-worklet) explains the real-time worklet side. Google's [casting documentation](https://support.google.com/googlecast/answer/6375059) distinguishes tab casting from optimized direct playback.

## Verification

Measured on the development PC: **RTX 5070 Ti, 16 GB**, PyTorch 2.10.0+cu128. Short-context model profiling took approximately **23–29 ms per inference** after warmup in a standalone test. A 30-second browser audio-file test settled at **150 ms**, with real GPU calls around 25–29 ms. A combined video/audio test settled at **250 ms** and presented **28 fps from a 30 fps source**, with visible, clickable subtitle controls and no black startup picture. The browser path adds messaging, HTTP and scheduling overhead, so a stable 100 ms total buffer is not guaranteed. This verifies speed, shapes and numerical correctness; it is not an evaluation of separation quality on songs. `server.benchmark` writes your own results to `.local/benchmark.json`.

```powershell
.venv\Scripts\python.exe -m server.benchmark --runs 3
.venv\Scripts\python.exe -m pytest -q
npm ci
npm test
npm run check
# Optional browser integration test; keep scripts/start.ps1 running:
npx playwright install chromium
npm run test:browser
# Video, subtitle-control and pause/resume test, with restrictive page CSP:
$env:STRICT_CSP = '1'
$env:VIDEO_TEST = '1'
npm run test:browser
```

Tests cover PCM framing, stereo overlap-add and ring wraps, 100 ms stream alignment, incremental context/session ordering, delayed blend alignment, missed deadlines, reset/bypass, token authentication, origin restrictions, input limits, and concurrent inference exclusion. The browser test loads the actual unpacked extension into a fresh Chromium profile and processes local test noise through the real model. Video tests include frame-rate measurement, a retained startup picture, accessible subtitle controls and the Connected state. No external songs are used. The GitHub Actions workflow runs the unit/API checks without a GPU or model download.

To build a distributable ZIP, run `powershell -ExecutionPolicy Bypass -File .\scripts\package.ps1`. Unzip it before loading it as an unpacked extension. A ZIP is not a signed Chrome Web Store release.

## Local service details

- Binds to `127.0.0.1` only; not accessible from other devices on your LAN.
- Requires a random pairing bearer token for health and inference requests.
- Token lives in isolated extension storage and the ignored `.local/token.txt`, never in the page's main JavaScript world.
- Accepts extension origins, enforces fixed sample format and bounded request bodies, and rejects overlapping inference requests.
- Audio remains in memory. No song history, telemetry or audio files are written.
- Extension requests `activeTab`, `scripting`, `storage`, and access to `http://127.0.0.1:8765/*`. YouTube is accessed only after you invoke the extension.
- CPU mode (`.\scripts\start.ps1 -Cpu`) is available for diagnostics; live mode requires inference and transport to keep up with a 40 ms hop.

## License

This project's code is MIT licensed. Demucs and other dependencies retain their own licenses; see [THIRD_PARTY.md](THIRD_PARTY.md). Model weights are fetched from the official Demucs distribution on first use, never committed to this repository.
