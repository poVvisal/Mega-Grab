# Change-Impact Index

If you are changing X, open these cards first.

| If you change... | Open these cards | Does not hit |
|---|---|---|
| `manifest.json` (permissions, CSP, script order) | [Extension Manifest](../objects/runtime/manifest.md), [Background Worker](../objects/runtime/background-worker.md), [YouTube Page Overlay](../objects/ui/youtube-overlay.md) | [Flixmate Companion](../objects/downloads/flixmate-companion.md) WS protocol |
| Player response extraction (`ytInitialPlayerResponse`, Innertube, `pbj=1`) | [Player Response Extractor](../objects/youtube/player-response-extractor.md), [Innertube & PoToken](../objects/youtube/innertube-and-potoken.md), [player-response-extraction](../processes/player-response-extraction.md) | [Direct Browser Download](../objects/downloads/direct-browser-download.md) |
| `base.js` deciphering / `nsigFunction` / `signatureTimestampVar` | [Signature Decipherer](../objects/youtube/signature-decipherer.md), [signature-and-n-deciphering](../processes/signature-and-n-deciphering.md) | [SABR Client](../objects/youtube/sabr-client.md) |
| SABR streaming / `poToken` refresh | [SABR Client](../objects/youtube/sabr-client.md), [Innertube & PoToken](../objects/youtube/innertube-and-potoken.md) | [Flixmate Companion](../objects/downloads/flixmate-companion.md) |
| `background.*` / `content.*` message names or payloads | [cross-context-messaging](../processes/cross-context-messaging.md), [Background Worker](../objects/runtime/background-worker.md), [YouTube Page Overlay](../objects/ui/youtube-overlay.md), [Toolbar Popup](../objects/ui/toolbar-popup.md) | [Extension Manifest](../objects/runtime/manifest.md) |
| Download backends (direct, Flixmate WS, MP3/MP4 tasks) | [download-execution](../processes/download-execution.md), [Direct Browser Download](../objects/downloads/direct-browser-download.md), [Flixmate Companion](../objects/downloads/flixmate-companion.md), [Background Transcode Tasks](../objects/downloads/background-transcode-tasks.md) | [Signature Decipherer](../objects/youtube/signature-decipherer.md) |

## Outside consumers (pointing into this tree)

- **CrossPilot host (`../../`)**: loads and emulates this unpacked MV2 extension inside CrossPilot's sandboxed runtime (`reference/2.3.0_0/map/` is kept separate and untouched).
- **Flixmate desktop app (`127.0.0.1` WebSocket)**: external local companion service communicating with `js/vendor/background.js`.
