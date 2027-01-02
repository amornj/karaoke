# YouTube Karaoke store submission

Package version: 0.4.4. The audio model and processing are unchanged from 0.4.3.

## Description

Turn familiar YouTube music into an instrumental background for work, relaxation or singing practice. YouTube Karaoke reduces vocals with a bundled Mel-Band RoFormer AI model running locally on your computer through Chrome WebGPU.

No separate server, Python installation, subscription or API key is needed. Audio stays on your computer and is not uploaded to a cloud AI service.

FEATURES
- Adjust vocal removal from the original mix to an instrumental mix.
- Keep processing enabled as songs and advertisements change in the same YouTube tab.
- Change pitch by up to 12 semitones in either direction, with optional formant compensation.
- Shape the sound with an 8-band equalizer, filters, reverb, chorus and sound presets.
- Save sound settings for individual videos locally.
- Keep YouTube's normal video, subtitles and playback controls.
- Restore the original audio whenever you want.

HARDWARE AND PERFORMANCE
This is a demanding local AI extension. Use current desktop Chrome (minimum version 132) with hardware-accelerated WebGPU and sufficient available memory. A capable GPU is recommended. The model is bundled, so the extension download is approximately 430 MB.

The developer reports good speed and low delay on a Windows PC with an NVIDIA GeForce RTX 5070 Ti. The developer also tested a 27-inch Intel iMac (2019, as reported) with Radeon Pro 5500 XT 8 GB graphics and 8 GB RAM, and an M4 Mac mini. Both Macs were usable in those tests, with noticeable delay. These are individual observations, not a guarantee for every configuration.

The extension measures processing speed and automatically uses a longer audio buffer on slower hardware, while retaining the same AI model and precision. Fast hardware uses a shorter buffer. Startup takes several seconds. Actual delay depends on your computer, other applications, output device and casting. More buffering cannot compensate indefinitely when a computer cannot process audio fast enough.

Vocal reduction varies with the recording. Some voices or reverb may remain, and some instruments may be affected. Video continues in the normal player; processed audio follows by the processing delay.

HOW TO USE
1. Open a video on www.youtube.com in desktop Chrome.
2. Click YouTube Karaoke and choose "Remove vocals in this tab".
3. Wait for the AI model to prepare, then adjust vocal removal and sound controls.
4. Choose "Restore original audio" to stop.

To listen on a TV, use Chrome's "Cast tab" option. YouTube's own Cast button can send the original stream instead of the processed tab audio. Casting adds its own delay.

PRIVACY
The extension processes playback audio locally and stores preferences and saved video presets locally. There is no microphone capture, cloud audio upload or developer telemetry. Full details: https://github.com/amornj/karaoke/blob/main/PRIVACY.md

YouTube Karaoke is an independent extension and is not affiliated with or endorsed by YouTube or Google. Use it with content you are authorized to play.

## Single purpose

Reduce vocals in a user-selected YouTube tab using on-device AI, with related pitch and sound controls for instrumental listening and karaoke practice.

## Permission justifications

activeTab: Grants temporary access to the YouTube tab the user selects by clicking the extension. The popup checks that tab's URL and identifies the current video for optional local presets. No browsing history API or general website access is requested.

scripting: Injects the bundled local audio processor and its setup bridge into the selected YouTube tab after the user enables processing. Reconnects the processor after player or document transitions in that same enabled tab.

storage: Saves vocal-removal preferences and optional per-video audio presets in chrome.storage.local. Stores temporary per-tab enabled state, document identifiers and processing status in chrome.storage.session. Nothing is synced to a developer service.

offscreen: Creates an extension offscreen document with the WORKERS reason to host the dedicated local WebGPU inference worker. This keeps AI work independent of YouTube page lifecycle changes. Bundled code and model execute locally; audio is returned to the original tab.

## Remote code

No remote code. All executable JavaScript, WebAssembly, ONNX Runtime and AI model parts are included in the extension package. No remote scripts or model downloads are used during processing.

## Reviewer instructions

No extension login, API key or local server is required. Test on desktop Chrome 132+ with hardware-accelerated WebGPU and sufficient memory; a capable GPU is recommended. Open a YouTube video you are authorized to play, click the extension, wait for Connected, and choose Remove vocals in this tab. Initial model preparation takes several seconds. AI timing, buffer and late-window counts are shown in the popup. Set vocal removal to 100% to hear the estimated instrumental; reduce it to compare the original mix. Restore original audio stops processing. Move to another video in the same tab to confirm processing remains enabled. Older hardware automatically uses a longer buffer and may still be unable to sustain playback under heavy load.

The developer reports tests on an RTX 5070 Ti Windows PC (good speed and low delay), a 27-inch Intel iMac reported as 2019 with Radeon Pro 5500 XT 8 GB and 8 GB RAM (usable with delay), and an M4 Mac mini (usable with delay). These are developer observations, not guaranteed minimum specifications. No credentials or protected test media are supplied.
