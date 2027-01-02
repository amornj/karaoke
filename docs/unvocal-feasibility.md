# Unvocal Preview feasibility

January 2, 2027. Experimental version 0.5.0; not submitted to the Chrome Web Store. YouTube Karaoke 0.4.4 in `extension/` and its submitted package are unchanged.

The prototype captures one user-selected tab using Chrome `tabCapture` and processes its mixed audio in an offscreen extension document with the same bundled Mel-Band RoFormer checkpoint, precision and adaptive streaming profiles. Starting in a different tab restores the previous tab first. It has no website host permissions, content scripts or web-accessible resources. Audio is not uploaded and the preview does not record it to files.

## Measured results

Real Chrome for Testing 145.0.7632.6, Windows, RTX 5070 Ti. Original generated music and speech only; no external songs fetched. The local harness authorizes capture with Chrome's documented test allowlist and fixture-only host permissions. Those grants and the output-recording probes are absent from the preview package.

| Check | Result |
|---|---|
| HTML audio player | Real AI input and processed output confirmed |
| Cross-origin audio without CORS headers | Passed; 0 additional late windows or missing samples during the checked phase |
| Cross-origin iframe player | Passed; 0 additional late windows or missing samples during the checked phase |
| Web Audio buffer-source player | Passed; 0 additional late windows or missing samples during the checked phase |
| Full navigation between player patterns | Same capture/model session retained |
| Another tab selected for 15 seconds | 0 additional late windows or missing samples |
| Pause, seek and resume | Passed without replacing the capture session |
| Replace the page's audio element | Passed without replacing the capture session |
| Start processing another tab | Maximum 1 pending/active capture; old tab stopped and new tab processed |
| Stop | No active capture or offscreen host left |
| Stop during model startup | Remained disabled; no delayed restart or remaining host |

The captured source reported 44.1 kHz stereo input, with echo cancellation, noise suppression and automatic gain control disabled. The fast profile used a 351 ms model buffer. One recorded startup benchmark was 49.8 ms, and the initial measured inference was 48.2 ms. These are measurements on this PC, not minimum specifications or a guarantee for every load.

Chrome kept the captured document's `visibilityState` at `visible` while `chrome.tabs` confirmed it was not the selected tab. The test therefore reports inactive-tab playback, not a synthetic hidden-page simulation. Browser automation was attached during these checks; an extended unattended playback trial remains useful.

## Controlled output-quality check

The test recorded approximately 8 seconds of actual captured input and processed output from the original generated speech/instrumental mixture. It independently calibrated graph delay at 0% vocal reduction before recording 100% reduction. The player was sought to the start before calibration to avoid a loop boundary. The default effect chain was included.

- Input/reference correlation: 0.99845; input gain: 0.99834.
- Calibrated audio-graph delay: 357.19 ms, including the 351.20 ms model buffer and effect-chain delay. Tab loopback, speakers, casting and device latency are excluded.
- Fixed-gain backing SNR: 1.99 dB in the mixture, 13.47 dB after processing.
- Projected speech reduction: 26.88 dB in a two-source least-squares diagnostic.

This is one controlled speech-over-music fixture, not benchmark SDR or proof of singing quality across songs. No output-dependent delay fitting or gain normalization was used for the processed SNR. Earlier invalid measurement attempts included a loop boundary or omitted effect-chain delay; they were corrected rather than treated as valid quality results.

## Limits and next trial

These results establish the generic Chrome audio path across common player patterns. They do **not** establish live-song compatibility with every commercial music service. The developer subsequently reported that Spotify Web Player worked in Chrome with this preview. That is a user-reported live-service observation, not an independent assistant benchmark. TV casting remains untested.

A manual-toolbar test without fixture host permissions or the capture allowlist was prepared, but the available desktop automation could not bind the isolated Chrome for Testing window. An attempted automated shortcut also did not open the popup. The positive normal toolbar-invocation flow is therefore **not claimed as tested**. It follows Chrome's documented invocation mechanism and needs a normal user trial. Programmatically opening the popup as a browser tab without invoking the extension did not acquire audio access.

The ZIP is built separately from the instrumented test directory. It contains no recording hooks, local test server address, capture allowlist, test host permissions or synthetic inference delay. Following the user's Spotify trial and request, the release is now branded Unvocal 0.5.0 for GitHub and a replacement store submission. This branding change does not change the tested audio path or model.

References: [Chrome tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture), [Chrome audio capture guidance](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture).
