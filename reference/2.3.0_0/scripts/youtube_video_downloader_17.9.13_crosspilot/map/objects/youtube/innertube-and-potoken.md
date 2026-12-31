---
type: object
cluster: youtube
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# Innertube & PoToken

Bundled `youtubei.js` session manager (`Di` class) with BotGuard Proof-of-Origin (`poToken`) minting and IndexedDB player caching.

## Why this shape

Modern YouTube player APIs and SABR streaming reject unauthenticated or non-BotGuard requests; minting a `poToken` (`webPoMinter` + `getChallengeFromApi`) and caching `visitorData` keeps Innertube and SABR requests valid.

## Shape

- Session cache: `YouTubei.clientData` (`visitorData`, `poToken`, 1800s TTL) and IndexedDB `youtubei.js`.
- PoToken minting: `Di.getChallengeFromApi()` (`requestKey: "O43z0dpjhgX20SCx4KAo"`) + `webPoMinter`.
- Reload support: `reinitialize()` rebuilds the Innertube session when `decipher` or player calls fail.

Citations: `js/content/youtube.js` (`Di`, `getPlayerResponse`, `getChallengeFromApi`, `reinitialize`, `youtubei.js`)

## Connected to

- **owns:** [Player Response Extractor](player-response-extractor.md) (Innertube path), [Signature Decipherer](signature-decipherer.md) (`session.player`)
- **owned-by:** none
- **joins:** [SABR Client](sabr-client.md) (`getPoToken`)
- **looks-like-but-is-not:** `D` in `js/vendor/background.js` (scrapes `ID_TOKEN` and `INNERTUBE_CONTEXT_CLIENT_VERSION` for watch-page `pbj=1` requests)

## If you change this

- **Hits:** [Player Response Extractor](player-response-extractor.md), [Signature Decipherer](signature-decipherer.md), [SABR Client](sabr-client.md).
- **Does not hit:** [Flixmate Companion](../downloads/flixmate-companion.md) WebSocket transport.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | owns `innertube` and `youtubei` instances |
| `vendor/background.js` | bundles `youtubei.js` player/cipher logic |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js)
