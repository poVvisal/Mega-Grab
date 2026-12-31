---
type: object
cluster: youtube
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# Signature Decipherer

Player script (`base.js`) fetcher, AST extractor, and URL decipherer (`nsigFunction`, `signatureTimestampVar`, `decipher`).

## Why this shape

YouTube obfuscates stream URLs via `signatureCipher` / `cipher` and throttles downloads via the `n` query parameter; extracting the transform functions directly from `/s/player/<id>/player_es6.vflset/en_US/base.js` avoids hardcoded regexes that break on player updates.

## Shape

- Fetches `/s/player/${s}/player_es6.vflset/en_US/base.js` (cached via `Ti.fromCache`).
- Builds an isolated script (`disallowSideEffectInitializers: true`) extracting `nsigFunction` and `signatureTimestampVar`.
- Exposes `youtubeDownloader.decipher(url, signatureCipher, cipher)` and message handler `content.youtube-downloader.decipher` in `js/content/youtube.js`.

Citations: `js/content/youtube.js` (`decipher`, `content.youtube-downloader.decipher`, `nsigFunction`, `signatureTimestampVar`), `js/vendor/background.js` (`player_es6.vflset/en_US/base.js`)

## Connected to

- **owns:** none
- **owned-by:** [Innertube & PoToken](innertube-and-potoken.md)
- **joins:** [Player Response Extractor](player-response-extractor.md), [Direct Browser Download](../downloads/direct-browser-download.md)
- **looks-like-but-is-not:** [SABR Client](sabr-client.md) (SABR streams via `serverAbrStreamingUrl` instead of per-format `signatureCipher` URLs)

## If you change this

- **Hits:** [Direct Browser Download](../downloads/direct-browser-download.md) (deciphered URLs), [Extension Manifest](../runtime/manifest.md) (`'unsafe-eval'` CSP required for extracted script execution).
- **Does not hit:** [Toolbar Popup](../ui/toolbar-popup.md) layout.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | runs `youtubeDownloader.decipher` and handles `content.youtube-downloader.decipher` |
| `vendor/background.js` | bundles player cache & `base.js` AST extractor |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js), [js/vendor/background.js](../../../js/vendor/background.js)
