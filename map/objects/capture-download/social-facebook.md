---
type: object
cluster: capture-download
universe: live
status: verified
path: src/social/facebook.js
anchor: "globalThis.__LGH_SOCIAL_FB__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_SOCIAL_FB__ consumed by src/engine.js on facebook.com / m.facebook.com / fb.watch"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase1.test.mjs"
last_verified: 2026-12-31
---

# Facebook Media Extractor

Facebook HD/SD video and original-resolution image extractor (`src/social/facebook.js`, adapted from `orphic` under MIT License, exported as `globalThis.__LGH_SOCIAL_FB__`).

## Why this shape

Facebook hydrates media metadata into SSR `<script type="application/json">` islands and `__RELAY_STORE__` globals before playback starts, and serves preview images with `ctp=sWxH` alongside `cstp=sMaxWxMaxH` maximum dimensions.

## Shape & constraints

- Pure JS candidate ranking model (provenance → role → resolution).
- `expandFacebookCdnUrl` rewrites `ctp` to `cstp` on `fbcdn.net` URLs for full-resolution photos.
- `minePageStatePayloads` walks JSON islands and hydration globals with strict node and byte budgets.

## Connected to

- **owns:** `globalThis.__LGH_SOCIAL_FB__` (`isFacebookHost`, `expandFacebookCdnUrl`, `extractFromPayload`, `minePageStatePayloads`).
- **owned-by:** Injected into top-level `MAIN` frames by `src/background.js`.
- **joins:** `src/engine.js` (`runFacebookAdapterScan`).

## See

- Source: `src/social/facebook.js`
