# lemme-grab-hls — Repo Context & Impact Map

Entry router: [AGENTS.md](AGENTS.md). Scope: standalone zero-dependency Chrome/Edge MV3 (`dist/chrome/`) and Firefox 128+ MV2 (`dist/firefox/`) extension unifying opt-in HLS/MP4 downloading, Telegram WebK media downloading, and Addoncrop YouTube Downloader (via embedded CrossPilot MV2 sandbox on Chrome, and natively via MV2 event page + content scripts on Firefox).

## Runtime Architecture

```text
MAIN world (per frame, allowlisted tabs)     ISOLATED world          Extension process
┌────────────────────────────────────┐       ┌─────────────┐         ┌──────────────────────┐
│ muxer.js  → window.__LGH_MUXER__   │       │  bridge.js  │ runtime │    background.js     │
│ engine.js → intercept/cache/dl     │◄─────►│  theme +    │◄───────►│  allowlist, registry │
│ ui.js     → top frame Shadow DOM   │ post  │  relay +    │  Port   │  dynamic scripts,    │
└────────────────────────────────────┘ Msg   │  proxy port │◄───────►│  DNR CORS/Ref proxy  │
                                             └─────────────┘         │  + crosspilot-bg.js  │
Telegram WebK (web.telegram.org/*)                                   │  (offscreen+sandbox) │
┌────────────────────────────────────┐       ┌─────────────┐         └──────────▲───────────┘
│ telegram/content.js + webk-batch.js│◄─────►│theme-bridge │                    │ runtime msgs
└────────────────────────────────────┘       └─────────────┘         ┌──────────┴───────────┐
                                                                     │ popup.html / popup.js│
                                                                     └──────────────────────┘
```

- `muxer.js` and `engine.js` run in both top-level frames and embedded cross-origin player iframes inside allowlisted tabs.
- `ui.js` runs **only** in the top frame (guarded by `window.self !== window.top` in [src/ui.js](src/ui.js)).
- `bridge.js` bridges page `MAIN` world ↔ `background.js` and streams CORS/Referer-bypassed fetches over a `runtime.Port`.
- Telegram WebK scripts (`src/telegram/*`) run declaratively on `web.telegram.org/*`, `webk.telegram.org/*`, and `webz.telegram.org/*`.
- YouTube Downloader (`vendor/youtube-downloader/`) is packed at build time into `bundled/youtube-downloader-files.json`, auto-seeded into `chrome.storage.local` (`__APP_FILES__`) on first run by [src/background.js](src/background.js), and executed inside CrossPilot's `offscreen` + `sandbox` runtime (`vendor/crosspilot/`).

## File Inventory (all `live`)

| File | World / Role | Owns |
|---|---|---|
| [src/background.js](src/background.js) | Service worker / MV2 bg | `chrome.action`/`browserAction` guards + `importScripts("js/crosspilot-bg.js")` on Chrome, first-run YouTube Downloader seeding, opt-in `*.domain.com` allowlist, `storage.local` state, dynamic `registerContentScripts` (`lgh-isolated`, `lgh-main`), `webNavigation` iframe injection, per-tab stream/task registry, `declarativeNetRequest` proxy (`lgh-proxy-stream`) |
| [src/firefox-chrome-shim.js](src/firefox-chrome-shim.js) | Firefox MV2 shim | Wraps callback-less `chrome.*` calls onto Promise-returning `browser.*` and polyfills Chrome's `declarativeNetRequest` enum constants (`RuleActionType`, `HeaderOperation`, `ResourceType`, `DomainType`, `RequestMethod`) missing in Firefox for bundled YouTube Downloader scripts |
| [src/bridge.js](src/bridge.js) | `ISOLATED` content script | `lgh:frame-init` handshake, `html[data-lgh-theme]` + `settings-changed` sync, `window.postMessage` ↔ `runtime.sendMessage` relay, `lgh-proxy-stream` Port client with zero-copy `ArrayBuffer` transfer |
| [src/stream-utils.js](src/stream-utils.js) | `MAIN` world (all frames) | Pure Tier 1 stream utilities: manifest classification/absolutizing/synthetic `blob:` identities, regex rewrite/block capture rules, 200 ms video+audio track pairing, HLS variant grouping, `HEAD` size estimation math, binary magic-byte validation & PNG/JPEG wrapper stripping, and header allowlist (`filterAllowedHeaders`); exports `window.__LGH_UTILS__` |
| [src/embed-extractors.js](src/embed-extractors.js) | `MAIN` world (all frames) | Tier 2 iframe & embed player extractors for Vimeo, PandaVideo, Wistia, BunnyCDN, Mux, and Cloudflare Stream; exports `window.__LGH_EMBEDS__` |
| [src/courses/adapters.js](src/courses/adapters.js) | `MAIN` world (top frame) | Tier 2 in-browser course adapters (Udemy curriculum API, Hotmart `__NEXT_DATA__`, Teachable/Thinkific/Kajabi/Kiwify/Skool & generic `.pdf`/`.zip`/`.vtt`/`.srt` attachment scanner); exports `window.__LGH_COURSES__` |
| [src/engine.js](src/engine.js) | `MAIN` world (all frames) | `fetch`/`XHR`/`JSON.parse`/`TextDecoder`/`Worker` hooks, `PerformanceObserver`, `<video>` scanner, capture rules, 200 ms track pairing, HLS grouping & `HEAD` size probes, RAM segment prefetcher + 206 Range chunked fallback, HLS/fMP4/AES-128/direct downloader with magic-byte validation & image-wrapper stripping, `window.__LGH_MUXER__` caller |
| [src/muxer.js](src/muxer.js) | `MAIN` world (all frames) | Pure in-browser MPEG-TS → MP4 remuxer and fMP4 dual-track merger; exports `window.__LGH_MUXER__` |
| [src/ui.js](src/ui.js) | `MAIN` world (top frame only) | Shadow DOM universal player bar (`lgh-universal-bar-host`, docked below player or bottom-center) with Downloads dropdown, Screenshot, Cinema mode, PiP, and A-B Looper |
| [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js) | `ISOLATED` (`web.telegram.org/*`) | `tmd_theme` sync and `tmd:theme-changed` / `tmd:set-theme` bridge |
| [src/telegram/content.js](src/telegram/content.js) | `MAIN` (`web.telegram.org/*`) | Telegram WebK media viewer, story, audio, and bubble context-menu downloader |
| [src/telegram/webk-batch.js](src/telegram/webk-batch.js) | `MAIN` (`web.telegram.org/*`) | Telegram WebK multi-select batch `D/L` downloader and progress card |
| [src/telegram/weba-batch.js](src/telegram/weba-batch.js) | `MAIN` (`web.telegram.org/a/*`) | Telegram WebA right-click `"Download"` / `"Download Selected (N)"` context menu + top selection toolbar `"Download (N)"` batch downloader (direct DOM + MediaViewer fallback) |
| [src/telegram/styles.css](src/telegram/styles.css) | `MAIN` (`web.telegram.org/*`) | Telegram WebK downloader UI styles |
| [src/popup.html](src/popup.html) | Extension popup markup/CSS | Dual-view popup (Main downloads/streams view + Gear-toggled Settings view), icons, animated toast, live task cards |
| [src/popup.js](src/popup.js) | Extension popup logic | `lgh:popup-get-state`, live `lgh:popup-task-updated` progress/Pause/Cancel/Queue, Settings view toggle, context cards (Telegram `/k/` switcher & YouTube Downloader), theme toggle (`lgh_popup_theme` + `lgh_theme` + `tmd_theme`) |
| [src/icons/](src/icons/) | Static assets | `icon16.png`, `icon48.png`, `icon128.png` |
| `vendor/crosspilot/` | Embedded MV2 runtime | CrossPilot `offscreen` + `sandbox` + `bridge` runtime (`js/crosspilot-bg.js`, `html/offscreen.html`, `html/sandbox.html`, `html/popup.html`, `html/options.html`, `js/content/*`) |
| `vendor/youtube-downloader/` | Bundled guest extension | Addoncrop YouTube Downloader (`v17.9.13`, MV2) packed into `bundled/youtube-downloader-files.json` at build time |
| [manifests/base.json](manifests/base.json) | Shared base manifest | `version`, `permissions`, `host_permissions`, `web_accessible_resources`, `action`, `icons`, Telegram `content_scripts` |
| [manifests/chrome.json](manifests/chrome.json) | Chrome/Edge MV3 overrides | `minimum_chrome_version` (`120`), `sandbox` (`html/sandbox.html`), `background.service_worker` |
| [manifests/firefox.json](manifests/firefox.json) | Firefox 128+ MV2 overrides | `browser_specific_settings.gecko` (`128.0`), `browser_action`, native `background.scripts` + YouTube `content_scripts`, `'unsafe-eval'` CSP (no CrossPilot/offscreen) |
| [scripts/build.mjs](scripts/build.mjs) | Build & pack CLI | Merges manifests for `chrome` (`.zip`) & `firefox` (`.xpi`), copies `src/` + target vendor assets, validates `REQUIRED_RUNTIME_FILES`, writes deterministic archives |
| [scripts/check.mjs](scripts/check.mjs) | Sync & integrity checker | Syntax check, version parity, markdown links, `CONTEXT.md` hygiene & contract symbol verification, soft git-diff reminder |
| [.github/workflows/release.yml](.github/workflows/release.yml) | CI / Release | `npm run check`, `npm run pack`, archive test, `SHA256SUMS.txt`, GitHub Release publish |

## Cross-World Contracts

**Idempotency guards** (safe against double-injection by `registerContentScripts` + `webNavigation.onCommitted`):
- `Symbol.for("lgh:bridge-initialized")` in [src/bridge.js](src/bridge.js)
- `Symbol.for("lgh:engine-initialized")` in [src/engine.js](src/engine.js)
- `Symbol.for("lgh:ui-initialized")` in [src/ui.js](src/ui.js)
- `if (window.__LGH_MUXER__) return;` in [src/muxer.js](src/muxer.js)

**`MAIN` global exports**:
- `window.__LGH_UTILS__` ([src/stream-utils.js](src/stream-utils.js), called by [src/engine.js](src/engine.js))
- `window.__LGH_EMBEDS__` ([src/embed-extractors.js](src/embed-extractors.js), called by [src/engine.js](src/engine.js))
- `window.__LGH_COURSES__` ([src/courses/adapters.js](src/courses/adapters.js), called by [src/engine.js](src/engine.js))
- `window.__LGH_MUXER__ = { remuxTsToMp4, muxFmp4Tracks }` ([src/muxer.js](src/muxer.js), called by [src/engine.js](src/engine.js))

**`storage.local` / `storage.sync` keys** (owned by [src/background.js](src/background.js) and `src/telegram/theme-bridge.js`):
- `lgh_allowed_domains` — `string[]` base domains (`*.domain.com` matching, with 2-part SLD handling)
- `lgh_settings` — `{ prefetchEnabled: boolean, remuxMp4: boolean }`
- `lgh_theme` — `"light" | "dark"` (mirrored to popup `localStorage` as `lgh_popup_theme` and `tmd_theme` in [src/popup.js](src/popup.js))
- `__APP_FILES__` / `__APP_DATA__` — CrossPilot guest extension storage seeded from `bundled/youtube-downloader-files.json` on first run

**`window.postMessage` channels** (`event.data.__lghChannel`):
- `CH_TO_ISOLATED = "lgh:main->iso"` — `engine.js` / `ui.js` → `bridge.js`: `request-init`, `set-theme`, `stream-upsert`, `task-upsert`, `task-dismiss`, `trigger-download`, `cancel-download`, `proxy-fetch`, `proxy-abort`
- `CH_TO_MAIN = "lgh:iso->main"` — `bridge.js` → `engine.js` / `ui.js`: `init-state`, `theme-changed`, `settings-changed`, `proxy-response`, plus relayed `lgh:streams-changed`, `lgh:task-updated`, `lgh:exec-download`, `lgh:exec-cancel`

**`runtime` messages** (handled in [src/background.js](src/background.js)):
- Frame → BG: `lgh:frame-init`, `lgh:stream-upsert`, `lgh:task-upsert`, `lgh:task-dismiss`, `lgh:trigger-download`, `lgh:cancel-download`
- Popup → BG: `lgh:popup-get-state`, `lgh:popup-set-domain`, `lgh:popup-set-settings`, `lgh:trigger-download`
- BG → Top frame: `lgh:streams-changed`, `lgh:task-updated`
- BG → Target frame: `lgh:exec-download`, `lgh:exec-cancel`
- BG → Popup: `lgh:popup-streams-changed`, `lgh:popup-task-updated`

**Streaming proxy Port**:
- Name: `"lgh-proxy-stream"` ([src/bridge.js](src/bridge.js), [src/background.js](src/background.js))
- Client → BG: `fetch` (`{ url, referer, responseType, headers }`), `abort`
- BG → Client: `text`, `meta`, `chunk` (`b64`, decoded and transferred zero-copy in `bridge.js`), `end`, `error`

## Change-Impact Matrix

| If you change... | Hits (also inspect / update) | Does not hit |
|---|---|---|
| `src/` file names, additions, or removals | [scripts/build.mjs](scripts/build.mjs) (`REQUIRED_RUNTIME_FILES`), [src/background.js](src/background.js) (`syncDynamicContentScripts`, `injectFrameScripts`) | `src/muxer.js`, `src/popup.html` |
| `CH_TO_ISOLATED` / `CH_TO_MAIN` channel or message shapes | [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js), [src/ui.js](src/ui.js) | `src/muxer.js`, `src/popup.js` |
| `lgh:*` runtime message shapes | [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), and [src/popup.js](src/popup.js) (for `popup-*` / `trigger-download`) | `src/muxer.js` |
| `lgh-proxy-stream` Port protocol | [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js) (`proxy-response` handler) | `src/ui.js`, `src/popup.js`, `src/muxer.js` |
| `window.__LGH_MUXER__` API or return shape | [src/muxer.js](src/muxer.js), [src/engine.js](src/engine.js) | `src/background.js`, `src/bridge.js`, `src/ui.js`, `src/popup.js` |
| `storage.local` keys (`lgh_allowed_domains`, `lgh_settings`, `lgh_theme`) | [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/popup.js](src/popup.js) | `src/muxer.js`, `scripts/build.mjs` |
| Version bump / release tag | [manifests/base.json](manifests/base.json) (source of truth for CI tag `v<version>` in [.github/workflows/release.yml](.github/workflows/release.yml)), [package.json](package.json) | `src/*.js` |
| Permissions / Chrome manifest keys | [manifests/base.json](manifests/base.json), [manifests/chrome.json](manifests/chrome.json); verify `MANIFEST_KEY_ORDER` in [scripts/build.mjs](scripts/build.mjs) | `src/muxer.js`, `src/ui.js` |

## Recent Changes

*(Keep latest 8 one-line bullets; prune older entries on release — full history lives in git / GitHub Releases.)*

- 2026-12-30 · `feat` · Added Telegram WebA (`/a/`) single & multi-select downloading in [src/telegram/weba-batch.js](src/telegram/weba-batch.js) (right-click `"Download"` / `"Download Selected (N)"` context menu + top selection bar `"Download (N)"` button for videos, photos, audio, and documents, with direct DOM URL capture & automatic MediaViewer fallback routed through [src/telegram/content.js](src/telegram/content.js)'s shared queue).
- 2026-12-30 · `ui` · Reorganized [src/popup.html](src/popup.html), [src/popup.js](src/popup.js), and [src/ui.js](src/ui.js) with priority type sorting (`Videos` → `Audio` → `Files`), 10 MB video (bypassed when `durationSec > 30`) / 4 MB audio filter + `Show hidden` toggle, 2-tier cards (`.card { flex-shrink: 0 }`), real lesson/embed media titles (`mediaTitle`), compact 430 px player bar matching the expanded download card with a close `×` button, and inline `Subs` checkbox + English-default language dropdown with HLS VTT merging in [src/engine.js](src/engine.js).
- 2026-12-30 · `feat` · Added Tier 2 embed extractors & in-browser course adapters: [src/embed-extractors.js](src/embed-extractors.js) (Vimeo, PandaVideo, Wistia, BunnyCDN, Mux, Cloudflare Stream), [src/courses/adapters.js](src/courses/adapters.js) (Udemy same-origin curriculum API, Hotmart `__NEXT_DATA__`, Teachable/Thinkific/Kajabi/Kiwify/Skool & `.pdf`/`.vtt`/`.srt` attachment scanner), `#EXT-X-MEDIA:TYPE=SUBTITLES` parsing, and allowlisted auth/token header forwarding (`filterAllowedHeaders`) wired through [src/engine.js](src/engine.js) and [src/background.js](src/background.js).
- 2026-12-30 · `feat` · Added Tier 1 stream detection & validation upgrades: [src/stream-utils.js](src/stream-utils.js) (`window.__LGH_UTILS__`) + [src/engine.js](src/engine.js) (`JSON.parse`, `TextDecoder`, `Worker` deep-search hooks; manifest absolutizing & synthetic `blob:` identities; regex rewrite/block rules; 200 ms video+audio track pairing + single-buffer fMP4 merge in [src/muxer.js](src/muxer.js); HLS variant grouping & `HEAD` size estimation wired into [src/ui.js](src/ui.js)/[src/popup.js](src/popup.js); HTML/XML rejection & PNG/JPEG segment wrapper stripping).
- 2026-12-30 · `feat` · Added Firefox 128+ MV2 build target ([manifests/firefox.json](manifests/firefox.json), `dist/firefox/`, `.xpi` via `npm run pack` / `npm run build:firefox`) with [src/firefox-chrome-shim.js](src/firefox-chrome-shim.js) and `(globalThis.browser||chrome)` messaging/storage fixes so HLS/MP4, Telegram WebK, and YouTube Downloader run natively without CrossPilot/offscreen; added `action`/`browserAction` badge guards and `lgh:` message prefix guard in [src/background.js](src/background.js) (`BUNDLE_REV` `1.0.7-firefox-compat`).
- 2026-12-30 · `feat` · Replaced YouTube Downloader's generic SABR download spinner in `vendor/youtube-downloader/js/content/youtube.js` and `css/content/youtube.css` with a detailed horizontal progress bar card (title, quality pill, 3-stage stepper, live MB/speed/ETA, real **Pause/Resume** backpressure gate, and **Cancel**; bumped `BUNDLE_REV` to `1.0.6-yt-progress-fix` in [src/background.js](src/background.js)).
- 2026-12-30 · `ui` · Unified first-party UI surfaces ([src/popup.html](src/popup.html)/[src/popup.js](src/popup.js), [src/ui.js](src/ui.js), and [src/telegram/styles.css](src/telegram/styles.css)) onto Apple-style Frosted Glass (`#007aff`/`#0a84ff` accent), eliminated popup/dropdown horizontal scrollbars with zero-overflow Apple card layouts, kept `vendor/youtube-downloader/` on its clean YouTube-native CSS (`BUNDLE_REV` `1.0.4-yt-native` in [src/background.js](src/background.js)), and shipped GPU `scaleX`/`translateX` motion, in-place task patching, Retry + error alerts, collapsed corner restore pill, and WCAG 2.2 AA fallbacks.
- 2026-12-30 · `ui` · Reorganized [src/popup.html](src/popup.html) & [src/popup.js](src/popup.js) with SVG icons, `--ease-out` animations, a separate Gear-toggled Settings view (Engine Options + Allowed Sites), live in-popup download progress cards, and quick confirmation toasts in popup & [src/ui.js](src/ui.js).

## Build & Check Contract

Run from the workspace root (Node.js 18+):

```powershell
# Syntax, version parity, markdown links, CONTEXT.md hygiene & symbol checks
npm run check

# Build unpacked dist/chrome/ (or pack .zip)
npm run build
npm run pack
```

- `npm run build` copies `src/` + `vendor/crosspilot/`, packs `bundled/youtube-downloader-files.json`, and validates all manifest-referenced assets and `REQUIRED_RUNTIME_FILES` before exiting 0.
- Note: [.github/workflows/release.yml](.github/workflows/release.yml) targets branch `main` and tags `v*`.
