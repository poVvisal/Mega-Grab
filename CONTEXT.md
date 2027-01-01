# Mega Grab — Workspace Context

Entry router: [AGENTS.md](AGENTS.md). System map (object cards, cross-world contracts, process flows, impact index): [map/AGENTS.md](map/AGENTS.md).

## Runtime Architecture

```text
MAIN world (allowlisted frames)             ISOLATED world          Extension process
┌───────────────────────────────────┐       ┌─────────────┐         ┌──────────────────────┐
│ stream-utils / embeds / courses   │       │  bridge.js  │ runtime │    background.js     │
│ muxer.js  → window.__LGH_MUXER__  │◄─────►│  theme +    │◄───────►│  allowlist, registry │
│ engine.js → intercept/cache/dl    │ post  │  relay +    │  Port   │  dynamic scripts,    │
│ ui.js     → top Shadow DOM bar    │ Msg   │  proxy port │◄───────►│  DNR proxy, folders  │
└───────────────────────────────────┘       └─────────────┘         │  + CrossPilot (Chr)  │
Telegram WebK/WebA (web.telegram.org/*)                             └──────────▲───────────┘
┌───────────────────────────────────┐       ┌─────────────┐                    │ runtime msgs
│ telegram/content + webk/weba-batch│◄─────►│theme-bridge │         ┌──────────┴───────────┐
└───────────────────────────────────┘       └─────────────┘         │ popup.html / popup.js│
                                                                    └──────────────────────┘
```

- **Nouns (42 object cards, 6 clusters):** [map/objects/CONTEXT.md](map/objects/CONTEXT.md)
- **Verbs (6 cross-world processes):** [map/processes/CONTEXT.md](map/processes/CONTEXT.md)
- **Change-impact & external consumers:** [map/effects/CONTEXT.md](map/effects/CONTEXT.md)
- **3-Tier Bridge Delivery Pipeline:** [3tier-upgrade/CONTEXT.md](3tier-upgrade/CONTEXT.md)
- **Universes & 3-tier read rule:** [map/CONTEXT.md](map/CONTEXT.md) (`reference/2.3.0_0/` is `leftover`, excluded from build/map checks)

## Build & Check Contract

Run from the workspace root (Node.js 18+, Python 3 for ICM map verification):

```powershell
# Syntax, version parity, contract symbols, CONTEXT.md hygiene, and ICM map checks (map_check.py + links.py)
npm run check

# Build unpacked dist/chrome/ (MV3) & dist/firefox/ (MV2), or pack .zip / .xpi archives
npm run build
npm run pack

# Reverse impact lookup & diff-scoped signature check
python -I map/_tools/impact.py <repo-relative-path>
```

## Recent Changes

*(Keep latest 8 one-line bullets; prune older entries on release — full history lives in git / GitHub Releases.)*

- 2027-01-01 · `feat` · Added optional 3-tier Local Bridge (`Extension → Native Messaging → N_m3u8DL-RE`) across [src/shared/bridge-protocol.js](src/shared/bridge-protocol.js), [src/bridge-client.js](src/bridge-client.js), [bridge/host.mjs](bridge/host.mjs), [bridge/native-framing.mjs](bridge/native-framing.mjs), [bridge/process-manager.mjs](bridge/process-manager.mjs), and [bridge/install-host.mjs](bridge/install-host.mjs) with **Send to RE** / **Copy CLI** / `[RE]` task cards, `BINARY_NOT_FOUND` disabled UI + setup link, `maxConcurrent = 2` queueing, `sanitizeSaveName()`, `MAX_FRAME_BYTES = 1048576` enforcement, strict key redaction, `tests/phase5-bridge.test.mjs`, and updated ICM System Map (`map/objects/bridge/`) + scoped `3tier-upgrade/` stage contracts.
- 2027-01-01 · `fix` · Routed Firefox downloads directly to native manual browser save (`<a download>`) instead of the silent-blob Port in [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js), [src/bridge.js](src/bridge.js), [src/background.js](src/background.js), and [src/engine.js](src/engine.js), while keeping base64 chunk transfer and end-to-end `expectedSize` integrity guards for Chrome MV3 offscreen saves in [src/telegram/content.js](src/telegram/content.js) and [src/offscreen-blobs.js](src/offscreen-blobs.js).
- 2026-12-31 · `feat` · Delivered Phases 1–4 roadmap upgrades: Range-verdict guard, DRM detection/badges, BCP-47 subtitle ranking, image dimension sniffing, build trust audit ([src/stream-utils.js](src/stream-utils.js), [scripts/check.mjs](scripts/check.mjs)), Facebook/Reddit/X/TikTok/Instagram adapters ([src/social/facebook.js](src/social/facebook.js), [src/social/adapters.js](src/social/adapters.js)), JPEG EXIF/XMP & PNG `tEXt` provenance embedder ([src/shared/metadata.js](src/shared/metadata.js)), full MPEG-DASH MPD + `sidx` engine ([src/dash.js](src/dash.js)), progressive MP4 header-splice merger with `co64` promotion ([src/mp4-merge.js](src/mp4-merge.js)), streaming disk sink + LIVE HLS recording + `PerformanceObserver` passive discovery ([src/engine.js](src/engine.js)), IndexedDB download ledger/checkpoints/TTL cache/event bus ([src/shared/ledger.js](src/shared/ledger.js)), quality track selector ([src/shared/track-selector.js](src/shared/track-selector.js)), TTML/DFXP→VTT/SRT converter + SDH stripper ([src/shared/subtitles.js](src/shared/subtitles.js)), filename templates + empty-state diagnostics ([src/shared/filename-template.js](src/shared/filename-template.js)), and `Alt+G` / `Alt+Shift+G` hotkeys ([src/ui.js](src/ui.js)) with 37 passing `node:test` unit tests across `tests/phase1..4.test.mjs`.
- 2026-12-31 · `fix` · Silenced CrossPilot `Extension context invalidated` unhandled rejections and suppressed unsolicited `crosspilot.io` / `addoncrop.com` / `crxemulator.com` install, recommendations, and uninstall survey pages via [src/background.js](src/background.js) (`setUninstallURL` + `tabs.create` guards) and [scripts/build.mjs](scripts/build.mjs) (`patchCrossPilotRuntime`), alongside `${channel}` / CSP / reload noise fixes in [src/engine.js](src/engine.js) and [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js).
- 2026-12-31 · `feat` · Added `autoSave` (`Auto-save without prompt`, ON by default) + optional **Direct Save Folder** (File System Access API via [src/shared/fs-handle.js](src/shared/fs-handle.js), [src/folder-picker.html](src/folder-picker.html)/[src/folder-picker.js](src/folder-picker.js), and direct streaming in [src/offscreen-blobs.js](src/offscreen-blobs.js)) to bypass Chrome's *"Ask where to save"* dialog completely and write straight into `{video,audio,docs}/`, with automatic fallback to `downloads.download({ saveAs: false })` across [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js), [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js), [src/telegram/content.js](src/telegram/content.js), [src/popup.html](src/popup.html)/[src/popup.js](src/popup.js), and [scripts/build.mjs](scripts/build.mjs).
- 2026-12-31 · `chore` · Upgraded workspace to `icm-architect-plus` System Map (`map/` with 23 verified object cards across 5 clusters, 5 process cards, `map/effects/CONTEXT.md`, and `map/_tools/` scripts wired into `npm run check`), slimmed [CONTEXT.md](CONTEXT.md) to L1 catalog, added [CLAUDE.md](CLAUDE.md), and retired root `_tools/links.py`.
- 2026-12-31 · `chore` · Rebranded extension and repository identity to **Mega Grab** (`mega-grab`, `https://github.com/poVvisal/Mega-Grab`) across [package.json](package.json), [manifests/base.json](manifests/base.json), [manifests/firefox.json](manifests/firefox.json) (`mega-grab@mega-grab.local`), [src/popup.html](src/popup.html), [.github/workflows/release.yml](.github/workflows/release.yml), [README.md](README.md), [AGENTS.md](AGENTS.md), and source headers while keeping internal `lgh_*` storage/message contracts intact.
- 2026-12-31 · `feat` · Fixed Telegram multi-select `showSaveFilePicker` user-activation failures (batch auto-save + graceful fallback in [src/telegram/content.js](src/telegram/content.js)/[src/telegram/weba-batch.js](src/telegram/weba-batch.js)), added `organizeFolders` (`Sort into mega-grab/ folders`, ON by default) routing downloads zero-copy into `Downloads/mega-grab/{video,audio,docs}/` via `downloads.onDeterminingFilename` across [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js), [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js), and [src/popup.js](src/popup.js), and patched CrossPilot null-safety guards in `vendor/crosspilot/js/`.

