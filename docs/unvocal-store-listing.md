# Unvocal 0.5.0 store submission

## Description

Reduce vocals in the music tab you choose. Use Unvocal for karaoke singing practice, or enjoy the instrumental parts of familiar music to create an atmosphere for studying, working or relaxing.

Unvocal runs a bundled Mel-Band RoFormer AI model locally through Chrome WebGPU. No separate server, Python installation, subscription or API key is needed. Audio stays on your computer and is not uploaded to a cloud AI service.

MUSIC WEBSITES
Unvocal receives audio from your selected Chrome tab instead of depending on a particular website's player. It is designed for music listening on compatible websites, including YouTube, YouTube Music and Spotify Web Player. The developer reports that Spotify Web Player worked in a Chrome test. Compatibility can vary with the website, browser configuration and protected content. Some protected streams may not be available for processing. This extension works with browser tabs, not standalone music applications.

FEATURES
- Process one selected tab at a time. Starting in another tab restores the previous tab first.
- Adjust vocal reduction from the original mix to an instrumental mix.
- Continue processing across normal song changes and navigation within the captured tab.
- Change pitch by up to 12 semitones in either direction, with optional formant compensation.
- Shape the sound with an 8-band equalizer, filters, reverb, chorus and sound presets.
- Save your preferred sound settings locally.
- Keep the website's own video, subtitles and playback controls.
- Restore the original audio whenever you want.

HARDWARE AND PERFORMANCE
This is a demanding local AI extension. Use current desktop Chrome (minimum version 132) with hardware-accelerated WebGPU and sufficient available memory. A capable GPU is recommended. The model is bundled, so the download is approximately 430 MB.

The developer reports good speed and low delay on a Windows PC with an NVIDIA GeForce RTX 5070 Ti. Earlier versions of the same AI engine were also tried on a 27-inch Intel iMac (2019, as reported) with Radeon Pro 5500 XT 8 GB and 8 GB RAM, and an M4 Mac mini. Both Macs were usable in those tests with noticeable delay. These are individual observations, not guaranteed minimum specifications or new benchmarks of this version on those Macs.

The extension measures processing speed and automatically selects a longer audio buffer on slower hardware, retaining the same AI model and precision. Fast hardware uses a shorter buffer. Initial model preparation takes several seconds, during which the original audio continues. Actual delay depends on hardware, other applications and output devices. Longer buffering cannot compensate indefinitely when a computer cannot process audio fast enough.

Vocal reduction varies with the recording. Some voices or reverb may remain, and some instruments may be affected. Video continues in the normal player; processed audio follows by the audio-processing delay. TV casting is not a validated feature of this audio path.

HOW TO USE
1. Open a music website in desktop Chrome.
2. Click Unvocal in Chrome's toolbar, then choose "Remove vocals in this tab". Invoking it from the toolbar grants access to that tab.
3. Wait for the local AI model to prepare, then adjust vocal reduction and sound controls.
4. Choose "Restore original audio" to stop.
5. To process a different tab, open Unvocal there and start. The old tab is released first.

PRIVACY
Unvocal requests audio access to the selected tab. It does not need general permission to read all websites, does not access the microphone, and does not upload audio or telemetry. Saved sound settings and processing state stay local. Full details: https://github.com/amornj/karaoke/blob/main/PRIVACY-UNVOCAL.md

Unvocal was previously named YouTube Karaoke / Local Karaoke. It is an independent extension and is not affiliated with or endorsed by YouTube, Google, Spotify or any music service. Use it with content you are authorized to play.

## Single purpose

Reduce vocals in one user-selected music tab using on-device AI, for karaoke practice or instrumental background listening while studying and working, with related pitch and sound controls.

## Permission justifications

activeTab: Accesses the tab the user selects by invoking Unvocal from Chrome's toolbar. Reads that selected tab's URL to verify it is a normal HTTP/HTTPS page, and its identifier to request capture. No browsing history API or general website host permissions are requested.

tabCapture: Receives the mixed audio of the single user-selected tab for local vocal reduction and related audio effects. No microphone or screen-video capture is requested. Starting on another tab first releases the previous capture. Stopping or closing the tab ends processing.

storage: Saves sound preferences locally in chrome.storage.local and temporary selected-tab capture state, stream settings and diagnostic timing/levels in chrome.storage.session. No audio recording or cloud synchronization is performed.

offscreen: Hosts the selected-tab audio stream, AudioContext and dedicated local WebGPU inference worker using USER_MEDIA and WORKERS reasons. This keeps processing independent of the website's player DOM and lifecycle. All code, WebAssembly and AI weights are bundled locally.

## Reviewer instructions (500-character field)

No extension login, server or API key. Use desktop Chrome 132+ with hardware WebGPU and a capable GPU. Open a compatible music site, invoke Unvocal from Chrome's toolbar, then Remove vocals in this tab. Wait for startup. Set reduction to 100%; compare with Restore original audio. Starting in another tab releases the old tab. Initial original sound continues until AI is ready. Some protected streams cannot be captured. AI timing, buffer and late counts appear in the popup.
