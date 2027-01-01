---
type: object
cluster: capture-download
universe: live
status: verified
path: src/social/adapters.js
anchor: "globalThis.__LGH_SOCIAL__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_SOCIAL__ consumed by src/engine.js on Reddit, X/Twitter, TikTok, Instagram, and Threads"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase2.test.mjs"
last_verified: 2026-12-31
---

# Social Platform Media Adapters

Tier-2 social media extractor hub (`src/social/adapters.js`, exported as `globalThis.__LGH_SOCIAL__`) covering Reddit, X/Twitter, TikTok, Instagram, and Threads.

## Why this shape

Mirrors `src/courses/adapters.js` and `src/social/facebook.js`: pure JSON/SSR miners with strict node budgets that extract highest-resolution video, paired audio candidates, and full-res images/carousels from page state and intercepted GraphQL/API payloads without extra network requests.

## Shape & constraints

- Pure JS (no `chrome.*`), runnable in `MAIN` world and Node.js.
- Reddit generates `v.redd.it` `DASH_AUDIO_*` sibling probe URLs; Twitter upgrades photos to `name=orig`; TikTok distinguishes `downloadAddr` vs `playAddr` and extracts photo-mode slides; Instagram/Threads walks `carousel_media`.

## Connected to

- **owns:** `globalThis.__LGH_SOCIAL__` (`detectPlatform`, `extractFromJson`, `mineSocialPage`, per-platform extractors).
- **owned-by:** Injected into top-level `MAIN` frames by `src/background.js`.
- **joins:** `src/engine.js` (`scanJsonValueForMedia`, `runFacebookAdapterScan`).

## See

- Source: `src/social/adapters.js`
