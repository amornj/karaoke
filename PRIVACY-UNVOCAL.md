# Unvocal privacy policy

Effective date: January 2, 2027

Unvocal 0.5.0 (formerly YouTube Karaoke / Local Karaoke) reduces vocals and adjusts music using an AI model running locally in Chrome. This policy covers the extension distributed by amornj from [amornj/karaoke](https://github.com/amornj/karaoke).

## Selected-tab audio and page access

After you invoke the extension from Chrome's toolbar and enable vocal removal, Unvocal uses Chrome's tabCapture API to receive the mixed audio of that selected tab. It processes the audio in transient memory to reduce vocals and apply your chosen sound controls. Only one tab is processed at a time. Starting in another tab first releases the previous tab. Capture continues across normal navigation in that tab until you stop processing, close the tab, or Chrome ends the capture.

The AI model, program code and supporting runtime are bundled with the extension. Audio processing runs on your computer with WebGPU. Unvocal does not record audio to files, upload audio to the developer, send audio to a cloud AI service, or access your microphone or camera.

The extension reads the selected tab's URL to check that it is a normal HTTP/HTTPS website and uses its tab identifier to control capture. It does not store a browsing history, inspect website text or player elements, inject content scripts into websites, or request general host access to all websites. It does not read comments, messages, account credentials or other tabs' page content. The selected tab's audio may include any sound the website plays, including advertisements; use Unvocal only in the music tab you intend to process.

## Local storage and retention

Chrome's local extension storage holds the vocal-removal preference and any audio controls you choose to save with **Save settings**. Those records remain on your computer until you reset or clear the extension's data or uninstall it. Unvocal does not use Chrome Storage Sync.

Older YouTube Karaoke / Local Karaoke versions could store optional per-video presets, including a YouTube video identifier. Upgrading does not transmit those old records. They may remain locally until you clear the extension's data or uninstall it; Unvocal 0.5.0 saves general sound settings instead of new per-video records. The [older version's policy](PRIVACY.md) describes that earlier behavior.

Temporary audio buffers, processing timings, input/output sound levels, capture-stream settings, a session identifier and the selected tab identifier are used in memory or Chrome's session storage to run and recover playback. Audio buffers are overwritten as playback continues and processing resources are released when processing stops. Stopping replaces the active session state with an inactive status; Chrome clears session storage when the browser session ends. Capture device identifiers are temporary Chrome-internal identifiers, not microphone recordings.

## Sharing, tracking and purpose

Unvocal has no developer-operated server, analytics, advertising trackers, remote account system or telemetry upload. The developer does not receive your audio, selected-tab URL, saved preferences or performance information through the extension. This information is not sold, shared for advertising, used for credit decisions, or used to train an AI model. Local information is used only to provide vocal reduction, related sound controls and reliable playback.

Music websites, Chrome and the Chrome Web Store operate under their own privacy policies. Their normal playback, installation and update traffic is separate from Unvocal's local AI processing. Opening a support link or voluntarily submitting an issue sends the information you choose to provide to that support service. Please do not include private recordings, credentials or other sensitive information in public issues.

## Permissions

- **activeTab:** access the tab you select by invoking the extension, including its URL for the supported-page check, without requesting general website host permissions.
- **tabCapture:** obtain the audio stream from that selected tab for local vocal reduction. The extension does not capture screen video or microphone audio.
- **storage:** retain local audio preferences and temporary capture/processing state.
- **offscreen:** host the selected-tab audio connection and local WebGPU worker outside the music website's page lifecycle so processing can continue through normal navigation and background playback.

## Your controls and contact

Use **Restore original audio** to stop capture and processing. Use **Reset settings** for the saved Unvocal sound settings; clear the extension's data or uninstall it to remove all saved records, including presets left by older versions. No extension account is required.

For privacy questions, contact the developer through [the project's support page](https://github.com/amornj/karaoke/issues). Any future change in data handling will be reflected in this policy.

Unvocal is an independent extension and is not affiliated with or endorsed by YouTube, Google, Spotify or any other music service.
