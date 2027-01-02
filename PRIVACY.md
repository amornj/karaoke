# YouTube Karaoke privacy policy

Effective date: January 2, 2027

YouTube Karaoke (previously Local Karaoke) reduces vocals and adjusts the sound of YouTube playback using an AI model running locally in Chrome. This policy covers the extension distributed by amornj from [amornj/karaoke](https://github.com/amornj/karaoke).

## Audio and page access

After you enable vocal removal in a YouTube tab, the extension reads that tab's media audio into memory to separate vocals and apply your chosen sound settings. The model, program code and supporting runtime are bundled with the extension. Audio processing runs on your computer with WebGPU. Audio is not recorded to files, uploaded to the developer or sent to a cloud AI service. The extension does not access your microphone or camera.

The extension reads the active tab's URL to recognize supported YouTube pages and the current video identifier for per-song settings. It inspects media elements and playback events to maintain processing when the song or advertisement changes. It does not read comments, messages, account credentials or browsing history from other websites. Once enabled, processing continues in that tab until you stop it, close the tab or leave YouTube.

## Local storage and retention

Chrome's local extension storage holds your vocal-removal preference and any sound presets you choose to save. A saved song preset includes the YouTube video identifier and the selected audio controls. These records remain on your computer until you reset the relevant settings, clear the extension's data or uninstall the extension. The extension does not use Chrome Storage Sync.

Temporary audio buffers, processing timings, tab/document identifiers and enabled state are used in memory or Chrome's session storage to run and recover playback. Audio buffers are discarded as they are replaced and processing resources are released when processing stops. Session records are cleared as tabs close or processing is disabled; Chrome session storage is cleared when the browser session ends.

## Sharing, tracking and purpose

The extension has no developer-operated server, analytics, advertising trackers, remote account system or telemetry upload. The developer does not receive your audio, URLs, saved presets or performance information through the extension. This information is not sold, shared for advertising, used for credit decisions, or used to train an AI model. Local data is used only to provide vocal removal, related sound controls and reliable playback.

YouTube, Chrome, the Chrome Web Store and any casting service you choose operate under their own privacy policies. Their normal playback, installation, update and casting traffic is separate from the extension's local AI processing. Opening a support link or voluntarily submitting an issue sends the information you choose to provide to that support service. Please do not include private recordings, credentials or other sensitive information in public issues.

## Permissions

- **activeTab:** access the YouTube tab you choose by clicking the extension, without requesting general access to every website.
- **scripting:** attach the local audio processor and reconnect it to the supported tab's media player.
- **storage:** retain local preferences and temporary processing state.
- **offscreen:** host the local WebGPU worker outside the YouTube page lifecycle so background playback and song transitions can continue.

## Your controls and contact

Use **Restore original audio** to stop processing. Use **Reset settings** for the current song's preset; clear the extension's data or uninstall it to remove all saved extension preferences. No extension account is required.

For privacy questions, contact the developer through [the project's support page](https://github.com/amornj/karaoke/issues). Any future change in data handling will be reflected in this policy.

YouTube Karaoke is an independent extension and is not affiliated with or endorsed by YouTube or Google.
