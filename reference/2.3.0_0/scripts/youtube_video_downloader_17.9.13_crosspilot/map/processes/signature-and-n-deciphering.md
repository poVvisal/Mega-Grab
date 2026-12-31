---
type: process
status: verified
verified_at: 2026-12-30
consumes:
  - ../objects/youtube/player-response-extractor.md
  - ../objects/youtube/innertube-and-potoken.md
produces:
  - ../objects/youtube/signature-decipherer.md
---

# signature-and-n-deciphering

Fetches YouTube's `base.js` player script, extracts cipher/`n`-sig transforms via AST, and deciphers stream URLs.

## Input → Movement → Output

Takes a format's `url`, `signatureCipher`, or `cipher` from `playerResponse.streamingData`. Loads or caches the matching `base.js` player, extracts `nsigFunction` and `signatureTimestampVar`, and evaluates the transform. Outputs a usable, unthrottled `googlevideo.com` URL.

## Why this shape

Hardcoded signature regexes break whenever YouTube rotates `base.js`; AST extraction via `youtubei.js` adapts to new player versions automatically.

## Steps

1. Cache lookup: checks `Ti.fromCache(t, playerId)` in `js/content/youtube.js` / `js/vendor/background.js`.
2. Player download: if uncached, fetches `/s/player/${s}/player_es6.vflset/en_US/base.js`.
3. AST extraction: extracts `nsigFunction` and `signatureTimestampVar` with `disallowSideEffectInitializers: true`.
4. Decipher & retry: `youtubeDownloader.decipher(url, signatureCipher, cipher)` runs `innertube.session.player?.decipher(...)`; on failure, calls `reinitialize()` and retries once.

## If you change this

- **Hits:** [Direct Browser Download](../objects/downloads/direct-browser-download.md), [Extension Manifest](../objects/runtime/manifest.md) (`'unsafe-eval'` CSP).
- **Does not hit:** [SABR Client](../objects/youtube/sabr-client.md) (uses `serverAbrStreamingUrl` + `poToken` instead).

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | exposes `youtubeDownloader.decipher` and `content.youtube-downloader.decipher` |
| `vendor/background.js` | bundles `base.js` cache & AST extractor |

## See

- Objects: [Signature Decipherer](../objects/youtube/signature-decipherer.md), [Innertube & PoToken](../objects/youtube/innertube-and-potoken.md)
- Source: [js/content/youtube.js](../../js/content/youtube.js), [js/vendor/background.js](../../js/vendor/background.js)
