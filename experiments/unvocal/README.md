# Unvocal Preview

An experimental **single selected tab** audio path. The submitted YouTube Karaoke 0.4.4 extension in `extension/` is unchanged. This preview has not been submitted to the Chrome Web Store.

The preview uses Chrome `tabCapture` to obtain the selected tab's mixed audio, then runs the existing Mel-Band RoFormer, streaming engine and effects locally in an extension offscreen document. It does not inspect the website's player, inject content scripts or require website host permissions. Only one capture/model host is active at a time. Starting in another tab restores the previous tab first.

## Trying it

1. Stop vocal removal in the previous extension with **Restore original audio** before trying this separate preview.
2. Build with `node scripts/build-unvocal.mjs`, or extract the prepared preview ZIP. At `chrome://extensions`, use **Load unpacked** and choose the extracted folder containing `manifest.json`.
3. Open a music website, click **Unvocal Preview** in Chrome's toolbar, then **Remove vocals in this tab**. The toolbar invocation grants access to that selected tab. A normal extension page opened directly in a browser tab does not grant this access.
4. Original audio continues during model startup. When the AI buffer is ready, the output crossfades to the processed sound. Playback stays enabled across media replacements and normal navigation within the captured tab.
5. Use the popup's **Restore original audio** to stop capture and release its model/audio host. Starting processing in a different tab also releases the old tab first. **Save settings** stores audio controls locally, rather than identifying songs on each service.

Use hardware-accelerated WebGPU in desktop Chrome 132+. The checkpoint, precision, 44.1 kHz stereo processing, automatic fast/efficient profile selection and effects are shared with 0.4.4. This changes the audio input path, not the AI quality or hardware requirements.

## Permissions and privacy

The preview requests `activeTab`, `tabCapture`, `storage` and `offscreen`. Its manifest has no `host_permissions`, `<all_urls>`, content scripts or web-accessible resources. It does not need a separate permission for each music service, access the microphone, collect browser history, or upload audio. All model/code parts are bundled. Audio remains in transient local buffers; it is not saved to a recording file by the preview. Local extension storage holds saved sound settings and session state. Diagnostic input/output levels and processing timings remain local.

Capturing a tab covers the audio that Chrome exposes from that tab. It is not an operating-system audio filter or a processor for the Spotify desktop application. Protected media, Chrome's internal pages, and other sources Chrome refuses to expose are outside the supported capture path. Spotify DRM playback has not been tested. Casting has not been validated for this path.

## Verification

Run `node scripts/test-unvocal.mjs` for real Chrome capture, real WebGPU inference, audio/media/Web Audio/iframe fixtures, navigation, inactive-tab playback, switching the selected tab, and stop/cancellation checks. Inputs are the project's original generated speech/instrumental fixtures. No external songs are downloaded.

The automated harness adds host access **only to its isolated local test build** for fixture identification and uses Chrome's documented test allowlist to authorize capture. An optional manual toolbar check uses the preview's real permissions without that allowlist or host access (`UNVOCAL_GESTURE_ONLY=1`). That positive manual invocation check was not completed by the available desktop automation; the ordinary click-from-toolbar flow still needs a user trial. The test harness silences only its final output node so the computer's system volume/mute settings are untouched. It records input and output only for the local quality test; this recording hook is excluded from the preview build.

After the standard run, `.venv/Scripts/python.exe scripts/analyze-unvocal.py` measures a controlled original speech/music fixture. Graph delay is calibrated separately at 0% vocal reduction before evaluating 100% reduction. These figures are not a singing benchmark and do not establish compatibility with every live streaming service.

See the final [feasibility report](../../docs/unvocal-feasibility.md) for measured results and remaining live-service checks.
