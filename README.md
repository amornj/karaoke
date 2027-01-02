# Unvocal 0.5.0

Local AI vocal reduction in **one selected Chrome music tab**, for karaoke practice or instrumental background listening while studying and working. Formerly YouTube Karaoke / Local Karaoke.

[Download the extension ZIP](https://github.com/amornj/karaoke/releases/download/v0.5.0/unvocal-0.5.0.zip) · [Privacy policy](PRIVACY-UNVOCAL.md) · [Support](https://github.com/amornj/karaoke/issues)

Unvocal receives the mixed audio of the tab you select using Chrome tabCapture. A bundled Mel-Band RoFormer model runs locally through WebGPU, with the same checkpoint, precision and adaptive streaming profiles as YouTube Karaoke 0.4.4. No separate server, Python installation, API key or runtime model download is needed. Audio is not uploaded.

## Install

1. Download the release ZIP above and extract it. The extracted folder must contain `manifest.json` and all model parts.
2. In desktop Chrome 132+, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select that extracted folder.
3. Open a music website, invoke **Unvocal** from Chrome's toolbar, and choose **Remove vocals in this tab**. Original audio continues while the AI prepares.
4. Use **Restore original audio** to stop. Starting in another tab releases the previous tab first. Saved sound settings stay local.

If an older separately installed extension is still processing the same tab, stop it before enabling Unvocal. A Chrome Web Store update of the same item replaces the old installed version when published.

## Music sites and controls

The generic audio path is designed for compatible music websites, including YouTube, YouTube Music and Spotify Web Player. The developer reports successful Spotify Web Player use in Chrome. Compatibility can vary with the service, browser and protected content; this is not a guarantee for every stream or a processor for standalone music applications.

Adjust vocal reduction, pitch (±12 semitones), formant compensation, 8-band EQ, filters, reverb, chorus and sound presets. The website retains its own video, subtitles and playback controls. **Save settings** stores general sound preferences locally. Native tab capture follows normal navigation and player changes without inspecting website elements.

## Hardware and timing

Use hardware-accelerated WebGPU and sufficient available memory; a capable GPU is recommended. The download is approximately 430 MB because all model parts are bundled. Fast hardware keeps a short buffer (351 ms floor); slower hardware can use a longer buffer (about 1.5 seconds floor) with fewer overlapping AI calls. The model and precision do not change between profiles. Actual output/device latency is additional, and more buffering cannot make indefinitely slow hardware sustain real-time audio.

The RTX 5070 Ti controlled capture test selected the fast profile. Earlier versions of the same AI engine were tried by the developer on an Intel iMac and an M4 Mac mini with noticeable delay; those are not new 0.5.0 Mac benchmarks or minimum-spec guarantees. Vocal reduction varies by recording. Some voices/reverb may remain and some instruments may be affected. Casting is unvalidated for this audio path.

## Permissions and privacy

The release requests `activeTab`, `tabCapture`, `storage` and `offscreen`. It has no website host permissions, content scripts or web-accessible resources. Invoking the toolbar action grants access to the selected tab. There is no microphone capture, cloud audio upload, developer telemetry or general website-reading permission. See [the complete privacy policy](PRIVACY-UNVOCAL.md).

## Build and verify

The current tab-capture controller and audio host are in `experiments/unvocal/`; `scripts/build-unvocal.mjs` combines them with the shared AI/DSP runtime and popup template in `extension/`. The latter directory preserves the older YouTube-only 0.4.4 entry point for reference; **build Unvocal before loading from source**.

```powershell
npm ci
node scripts/build-unvocal.mjs
# Load .local/unvocal/build, or package a release:
powershell -ExecutionPolicy Bypass -File scripts/package.ps1
```

`node scripts/test-unvocal.mjs` tests real tab capture and WebGPU using original local generated audio across HTML audio, cross-origin media, iframe and Web Audio fixtures. It checks inactive-tab playback, navigation, pause/seek, media replacement, single-tab switching, Stop, and cancellation during startup. `.venv/Scripts/python.exe scripts/analyze-unvocal.py` measures actual captured input/output with independent delay calibration. Test recording hooks, local fixture host access and Chrome's test capture authorization are excluded from the release ZIP.

See [the feasibility report](docs/unvocal-feasibility.md) for measurements and limitations, including the uncompleted automated toolbar invocation check. The developer's subsequent Spotify report is recorded separately from automated fixture results. Tests use original generated material and do not fetch external songs or establish singing quality across genres.

[Third-party notices](THIRD_PARTY.md) · [Legacy 0.4.4 documentation](docs/youtube-karaoke-0.4.4.md)

Unvocal is independent and is not affiliated with or endorsed by YouTube, Google, Spotify or another music service.
