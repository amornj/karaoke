# Local Karaoke 0.3

A Chrome extension for local AI vocal removal, pitch shifting and practice on YouTube. Chrome runs the bundled HTDemucs vocal model using ONNX Runtime Web with WebGPU. The audio path needs no local server, API token, Python installation or initial weight download.

## Install or update

1. Get this repository using Git or the GitHub **Code → Download ZIP** menu and extract it. Use the complete **extension** folder, including the ONNX and WASM files.
2. Use desktop Chrome 132+ with graphics acceleration enabled. Open `chrome://extensions`, enable **Developer mode**, then choose **Load unpacked** and select **extension**. If already using that folder, click **Reload** on Local Karaoke. Refresh existing YouTube tabs once.
3. Play a video on www.youtube.com. Click the extension, wait for **Connected**, then **Remove vocals in this tab**. Original audio plays during model startup. The ON badge indicates that vocal removal is enabled for this tab, including while waiting for the next video. Use **Restore original audio** to stop it. The extension stores settings locally.
4. Version 0.2 users can close the legacy server terminal. The old Python helpers in this repository are only for legacy testing or model export.

The slider sets the proportion of the AI vocal estimate removed from the original stereo mix. Select 100% for karaoke. The AI estimates both channels, including off-center voices. The only way to deliberately mix the original back in during processing is to reduce the slider.

## Controls

Enable processing before using live controls. Change the key by ±12 semitones with cent precision and toggle formant compensation. Use YouTube's player for playback controls. Vocal removal and the current sound settings continue across videos in the same tab until you press **Restore original audio**, close the tab, or navigate away from YouTube. The model stays loaded during YouTube's internal navigation and reconnects if the player element changes. A full page load or refresh automatically prepares the model again, which takes a few seconds. Other tabs start disabled. Sound modes combine eight EQ bands, low/high cuts, room and hall reverbs, chorus and output level. An automatic compressor limits peaks. **Save for this song** remembers the sound settings locally under the YouTube video ID. **Reset settings** clears the saved preset.

To mirror to a TV, choose **Cast tab** from Chrome's Cast sources. Keep tab mirroring active. YouTube's own Cast button may send the original stream to the receiver. The extension leaves video, captions and controls with the native player. Audio follows video by the processing delay. Pitch processing, output devices and Cast may add latency.

## Timing and quality

The 44.1 kHz worklet keeps a rolling stereo context of 16,384 samples. It submits 5,120 new frames per hop. The output includes a 1,024-sample crossfade and a 1,024-sample reserve for delays. The neural network estimates a stereo vocal waveform and complex vocal spectrum. The extension combines both estimates, subtracts them from the aligned input, and crossfades overlapping predictions. Startup benchmarks the warmed network and chooses a fixed queue of 9,728, 12,288 or 13,312 samples (221, 279 or 302 ms at 44.1 kHz). The queue stays fixed for that session. A 200-window browser test on the developer PC at 279 ms had zero missed windows. The shorter 221 ms path is for faster hardware and is still experimental. The first activation includes a few seconds of model preparation. This is the processing buffer, not an end-to-end measurement at the speakers.

The worklet exchanges transferable arrays directly with a dedicated WebGPU worker started from an extension frame. Only one inference runs at a time and only the newest waiting window is retained. Late results fade in if still usable. A completely missed window can cause a brief dip or silence at full removal. Increasing GPU load can raise the late count in the popup. The sample clock keeps running at the same delay. Stopping manually reconnects the original sound.

The 87 MB ONNX model is exported from HTDemucs using short windows to meet live deadlines. The original pretrained model uses much longer context. Listen for remaining reverb, vocals or instrument loss. Protected players and cross-origin media that deny Web Audio access are unsupported.

## Developer verification

The runtime, pitch engine and model are checked in. Build a ZIP with `powershell -ExecutionPolicy Bypass -File scripts/package.ps1`. Unzip the resulting archive before using **Load unpacked**.

```powershell
npm ci
npm run check
npm test
npx playwright install chromium
$env:VIDEO_TEST = '1'
npm run test:browser
```

The browser smoke test loads a separate test profile and intercepts a simulated player URL locally. It uses a noise file and a moving test pattern, checks actual WebGPU calls, late frames, pitch and audio effects, subtitle control access, pause/resume, stop and re-enable. Navigation checks cover a reused media element, a replaced element, a full document load, separate tabs, settings persistence and stopping during startup. The test build grants the fixture host permission so Playwright can stand in for a toolbar click. The shipped extension retains the same-origin access granted by Chrome's activeTab permission after the initial toolbar invocation. It exercises a simulated player, with hardware TV mirroring and real song separation requiring separate listening tests.

To re-export the model on a development machine with the cached HTDemucs checkpoint, use Python 3.12 with the Demucs/Torch dependencies in requirements.txt and install onnx, onnxsim and onnxruntime. Run `python scripts/export-model.py`. The export retains the time and spectral branches and stores large kernels as float16. The extension supplies its own STFT/iSTFT. See THIRD_PARTY.md for attribution.

To compare the packaged WebGPU output against PyTorch, re-export locally to create the reference noise fixture and set `$env:COMPARE_REFERENCE = '1'` before running the browser test. Set `$env:VIDEO_TEST = '1'` to include native video playback. The comparison checks numerical parity over the same short window. The 279 ms browser run shown here used a test pattern with noise and enabled pitch, EQ, chorus and room effects. Live YouTube playback, vocal quality with real songs and the receiver still need listening tests.
