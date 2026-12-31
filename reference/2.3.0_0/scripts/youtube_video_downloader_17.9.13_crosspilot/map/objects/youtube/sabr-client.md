---
type: object
cluster: youtube
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# SABR Client

In-browser Server-Adaptive Bitrate (`sabrDownload`) streamer that fetches adaptive audio/video via `serverAbrStreamingUrl` and `videoPlaybackUstreamerConfig`.

## Why this shape

When YouTube restricts direct progressive or adaptive `googlevideo.com` URLs, SABR lets the extension stream adaptive formats directly in the browser using `poToken` and dynamic `reloadPlayerResponse` / `streamProtectionStatusUpdate` recovery.

## Shape

- Method: `sabrDownload({ videoId, formats, serverAbrStreamingUrl, videoPlaybackUstreamerConfig, audioFormat, videoFormat, onProgress, onStart })`.
- Instantiates `bi` with `poToken: await this.youtubei.getPoToken(i)` and `clientInfo: { clientName, clientVersion }`.
- Handles `streamProtectionStatusUpdate` (re-mints `poToken`) and `reloadPlayerResponse` (updates `setStreamingURL` and `setUstreamerConfig`).

Citations: `js/content/youtube.js` (`sabrDownload`, `streamProtectionStatusUpdate`, `reloadPlayerResponse`)

## Connected to

- **owns:** none
- **owned-by:** `youtubeDownloader` in `js/content/youtube.js`
- **joins:** [Innertube & PoToken](innertube-and-potoken.md), [Player Response Extractor](player-response-extractor.md)
- **looks-like-but-is-not:** [Flixmate Companion](../downloads/flixmate-companion.md) (external desktop muxer) or [Background Transcode Tasks](../downloads/background-transcode-tasks.md)

## If you change this

- **Hits:** [Innertube & PoToken](innertube-and-potoken.md) (`getPoToken`), [Player Response Extractor](player-response-extractor.md) (`reloadPlaybackContext`).
- **Does not hit:** [Flixmate Companion](../downloads/flixmate-companion.md) WebSocket client.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | executes `sabrDownload` in the YouTube tab |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js)
