# YouTube Karaoke 0.4.4

Previously named Local Karaoke. Version 0.4.4 updates the product name and icons for the Chrome Web Store; the model and audio processing are unchanged from 0.4.3. See the [privacy policy](PRIVACY.md).

A Chrome extension for local AI vocal removal and pitch shifting on YouTube. Chrome runs the bundled **Mel-Band RoFormer** model using ONNX Runtime Web with WebGPU. The audio path needs no local server, API token, Python installation or initial weight download. Toolbar and popup behavior are unchanged from 0.3.2.

Version 0.4.3 measures warmed processing speed at startup and automatically selects a fast or efficient streaming profile. Both use the **same checkpoint, stereo sample rate and numeric precision**. Fast hardware retains the earlier low delay; slower hardware submits fewer overlapping AI jobs and buffers longer. Model parts are now verified and assembled one at a time, avoiding simultaneous retention of all six temporary parts in RAM. Old Intel/Radeon Macs still require a real-device trial; this is not a guarantee for every GPU or memory configuration.

## Install or update

1. Get this repository using Git or the GitHub **Code → Download ZIP** menu and extract it. Use the complete **extension** folder, including all six `vocal-model-*.bin` files, `model.json` and the WASM files. The model is about **463 MB**; keep every part together.
2. Use desktop Chrome 132+ with graphics acceleration enabled. Open `chrome://extensions`, enable **Developer mode**, then choose **Load unpacked** and select **extension**. For an update, copy all files from the new **extension** folder into the folder Chrome already loads, click **Reload** on YouTube Karaoke (previously Local Karaoke), and refresh existing YouTube tabs. This keeps one installed copy and ensures the worker and audio worklet use the same version.
3. Play a video on www.youtube.com. Click the extension, wait for **Connected**, then **Remove vocals in this tab**. Original audio plays during model startup. The ON badge indicates that vocal removal is enabled for this tab, including while waiting for the next video. Use **Restore original audio** to stop it. The extension stores settings locally.
4. Version 0.2 users can close the legacy server terminal. The old Python helpers in this repository are only for legacy testing or model export.

The slider sets the proportion of the AI vocal estimate removed from the original stereo mix. Select 100% for karaoke. The AI estimates both channels, including off-center voices. The only way to deliberately mix the original back in during processing is to reduce the slider.

## Controls

Enable processing before using live controls. Change the key by ±12 semitones with cent precision and toggle formant compensation. Use YouTube's player for playback controls. Vocal removal and the current sound settings continue across videos in the same tab until you press **Restore original audio**, close the tab, or navigate away from YouTube. The model stays loaded during YouTube's internal navigation and reconnects if the player element changes. A full page load or refresh automatically prepares the model again, which takes a few seconds. Other tabs start disabled. Sound modes combine eight EQ bands, low/high cuts, room and hall reverbs, chorus and output level. An automatic compressor limits peaks. **Save for this song** remembers the sound settings locally under the YouTube video ID. **Reset settings** clears the saved preset.

Version 0.4.2 also reconciles playback after ad/player transitions, seek completion and a suspended audio context. It resumes processing when YouTube resumes playing; it does not force a paused video to play. Loading notifications keep the current GPU worker alive until a different top-level document is confirmed. A watchdog checks connection state once a second, outside the audio sample path. If the video and audio clock are running but AI progress stops for roughly seven seconds, it rebuilds the AI connection automatically. Explicit worker/processor errors trigger the same recovery. At most two recovery attempts are made within a minute; an unrecoverable initialization error or further failures restore original audio with an error message instead of leaving the tab silent. Restore also reconnects previously captured main players that are temporarily detached during an ad. The RoFormer model, inference settings and 351 ms buffer floor are unchanged.

To mirror to a TV, choose **Cast tab** from Chrome's Cast sources. Keep tab mirroring active. YouTube's own Cast button may send the original stream to the receiver. The extension leaves video, captions and controls with the native player. Audio follows video by the processing delay. Pitch processing, output devices and Cast may add latency.

## Timing and quality

The 44.1 kHz worklet keeps 30,429 samples (690 ms) of rolling stereo context. Both profiles use an 882-sample crossfade, an 882-sample reserve and 882 samples of right context. The model estimates a complex stereo vocal spectrum, which is reconstructed and subtracted from the aligned mix.

| Startup profile | Audio per inference | Calls per second | Minimum processing buffer |
|---|---:|---:|---:|
| Fast | 100 ms | 10 | 351 ms |
| Efficient | 500 ms | 2 | 1,501 ms |

Startup warms the model, discards cold timing samples and uses the median of six warmed full-path measurements. At 95 ms or less it selects Fast; otherwise it selects Efficient. The selected extraction is checked again before choosing one fixed buffer for that connection. Higher load can select a larger buffer. Re-enabling or reconnecting remeasures the current machine/load; the extension does not move playback boundaries during a connection. The efficient profile reduces the number of neural-network executions fivefold, not necessarily total GPU usage or end-to-end computation time by the same factor. It does not make a GPU sustainable if each inference still takes longer than its 500 ms audio hop.

The popup reports, for example, **AI 300/500 ms**: the latest complete inference/FFT/reconstruction took 300 ms against a 500 ms audio hop. The audio-buffer number is separate. Watch both the late count and actual continuity. The first activation takes several seconds. Processing-buffer measurements exclude output-device and TV latency; **100 ms end-to-end latency was not achieved**.

The worklet exchanges transferable arrays directly with a dedicated WebGPU worker hosted in the extension's [offscreen document](https://developer.chrome.com/docs/extensions/reference/api/offscreen). Version 0.4.1 moves that worker out of the YouTube frame so its host no longer shares the video's page lifecycle. The frame and service worker transfer the connection once at startup; audio samples never pass through Chrome's JSON runtime messages. Audio output remains in the YouTube tab for Cast tab. Stop, full navigation and closing the tab release that tab's worker; the shared host closes when unused. This reduces coupling to tab visibility but does not guarantee that Chrome, the GPU or a loaded computer will meet every deadline.

Only one inference runs at a time and only the newest waiting window is retained. Late results fade in if still usable. A completely missed window can cause a brief dip or silence at full removal. Increasing GPU load can raise the late count in the popup. The sample clock keeps running at the same delay. Stopping manually reconnects the original sound.

The model is Kimberley Jensen's Mel-Band RoFormer vocal checkpoint, with a GPU export rewrite and half-precision weight storage. All six model parts are bundled and verified before loading. It improved the included controlled speech/music fixtures over our previous HTDemucs configuration; the tested SCNet browser conversion was too slow. The 500 ms extraction also improved fixed-gain backing SNR on the three existing controlled fixtures versus 100 ms extraction: dry 16.09 → 16.99 dB, off-center/reverberant 15.05 → 15.50 dB, quiet 19.58 → 20.45 dB. These are one generated speech/music fixture and variants, not a singing or genre benchmark. See [the model comparison](docs/model-comparison.md), [recorded results](docs/model-comparison.json), and [adaptive-profile measurements](docs/adaptive-streaming.json).

Quality tests use original generated instrumental music and dry speech, with quiet and off-center/reverberant variants. They do not establish singing quality across songs or genres. Short context can leave reverb or remove instruments. Live-song listening and a physical TV still need separate evaluation. Protected players and cross-origin media that deny Web Audio access are unsupported.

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

Lifecycle regressions use a test-only output analyser to require nonzero audio, not just cached status. They cover a local ad iframe, a replayed same-document loading/complete notification, suspended audio, a controlled seeking/seeked ordering without playing, three main/ad/main element cycles, deliberate worker termination, respecting user Pause, and Stop during recovery with the main player detached. Status checks match the current document, activation and live player's epoch to avoid false passes from stale stats. These simulate lifecycle failures; they do not establish which event sequence a particular real YouTube advertisement emits, and a live YouTube ad session still needs user validation.

For the slower-hardware path, set `TEST_AI_DELAY_MS=250` before running a browser test. This adds latency to real model calls in the test build, exercises automatic profile selection and still checks actual output audio. It is a scheduling simulation on the available GPU, not an Intel Mac benchmark. The shipped worker has no artificial delay. `ASSERT_FAST_PROFILE=1` verifies that an otherwise idle fast GPU chooses the original 100 ms hop. `COMPARE_REFERENCE=1` with `REFERENCE_BLOCK=22050` checks the efficient extraction against a matching native waveform reference; the baseline 100 ms reference remains supported. Reload the extension and refresh YouTube after installing an update so the worker and audio worklet use the same version.

After the video smoke test creates its local fixture, run `$env:ASSERT_BACKGROUND='1'; npm run test:background` to check inactive-tab playback. This launches an isolated native Chrome profile with normal background scheduling flags and no page debugger, switches away and back three times, and includes a 12-second hidden phase. It asserts actual `hidden` visibility, AI deadlines and full sample coverage, and records results in `.local/background-test/latest.json`. Test-only probes capture per-window queue/run times and real result arrival positions; offline replays check candidate buffers against the same deliveries. `TAB_SWITCHES=1` and `BACKGROUND_SECONDS=20` reproduce the longer single-switch trial. The final 351 ms build passed repeated switching and 130 hidden-phase windows with zero new late windows, missing samples or attenuated-coverage samples on the RTX 5070 Ti. See [background playback measurements](docs/background-playback.json) for failed shorter-buffer trials too. The fixture is muted procedural noise; real YouTube listening, other system loads and Cast still need evaluation.

For model export and comparisons, install matching CUDA PyTorch/Torchaudio first, then `pip install -r scripts/model-requirements.txt`. Run `python scripts/prepare-models.py --model roformer`, `python scripts/export-roformer.py --frames 70`, and `python scripts/pack-roformer.py --output extension`. The exporter verifies its GPU algebra against the original PyTorch waveform before storing weights in half precision. See THIRD_PARTY.md for attribution. The old HTDemucs export helper now writes `.local/htdemucs-vocals.onnx` instead of changing the extension model.

To compare packaged WebGPU output against a prepared PyTorch fixture, set `$env:COMPARE_REFERENCE = '1'`, `REFERENCE_AUDIO` and `REFERENCE_BACKING` to its planar input and interleaved backing `.f32` paths, then run the browser test. `VIDEO_TEST=1` includes native video. The full-path comparison on an original speech/music window had RMS error 0.00001265; a subsequent silent input produced zero output. The 255 ms run used a local test pattern/noise and enabled pitch, EQ, chorus and room effects.
