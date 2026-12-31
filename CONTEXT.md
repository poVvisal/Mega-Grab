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

- **Nouns (27 object cards, 5 clusters):** [map/objects/CONTEXT.md](map/objects/CONTEXT.md)
- **Verbs (5 cross-world processes):** [map/processes/CONTEXT.md](map/processes/CONTEXT.md)
- **Change-impact & external consumers:** [map/effects/CONTEXT.md](map/effects/CONTEXT.md)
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

- 2026-12-31 · `fix` · Silenced CrossPilot `Extension context invalidated` unhandled rejections and suppressed unsolicited `crosspilot.io` / `addoncrop.com` / `crxemulator.com` install, recommendations, and uninstall survey pages via [src/background.js](src/background.js) (`setUninstallURL` + `tabs.create` guards) and [scripts/build.mjs](scripts/build.mjs) (`patchCrossPilotRuntime`), alongside `${channel}` / CSP / reload noise fixes in [src/engine.js](src/engine.js) and [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js).
- 2026-12-31 · `feat` · Added `autoSave` (`Auto-save without prompt`, ON by default) + optional **Direct Save Folder** (File System Access API via [src/shared/fs-handle.js](src/shared/fs-handle.js), [src/folder-picker.html](src/folder-picker.html)/[src/folder-picker.js](src/folder-picker.js), and direct streaming in [src/offscreen-blobs.js](src/offscreen-blobs.js)) to bypass Chrome's *"Ask where to save"* dialog completely and write straight into `{video,audio,docs}/`, with automatic fallback to `downloads.download({ saveAs: false })` across [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js), [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js), [src/telegram/content.js](src/telegram/content.js), [src/popup.html](src/popup.html)/[src/popup.js](src/popup.js), and [scripts/build.mjs](scripts/build.mjs).
- 2026-12-31 · `chore` · Upgraded workspace to `icm-architect-plus` System Map (`map/` with 23 verified object cards across 5 clusters, 5 process cards, `map/effects/CONTEXT.md`, and `map/_tools/` scripts wired into `npm run check`), slimmed [CONTEXT.md](CONTEXT.md) to L1 catalog, added [CLAUDE.md](CLAUDE.md), and retired root `_tools/links.py`.
- 2026-12-31 · `chore` · Rebranded extension and repository identity to **Mega Grab** (`mega-grab`, `https://github.com/poVvisal/Mega-Grab`) across [package.json](package.json), [manifests/base.json](manifests/base.json), [manifests/firefox.json](manifests/firefox.json) (`mega-grab@mega-grab.local`), [src/popup.html](src/popup.html), [.github/workflows/release.yml](.github/workflows/release.yml), [README.md](README.md), [AGENTS.md](AGENTS.md), and source headers while keeping internal `lgh_*` storage/message contracts intact.
- 2026-12-31 · `feat` · Fixed Telegram multi-select `showSaveFilePicker` user-activation failures (batch auto-save + graceful fallback in [src/telegram/content.js](src/telegram/content.js)/[src/telegram/weba-batch.js](src/telegram/weba-batch.js)), added `organizeFolders` (`Sort into mega-grab/ folders`, ON by default) routing downloads zero-copy into `Downloads/mega-grab/{video,audio,docs}/` via `downloads.onDeterminingFilename` across [src/background.js](src/background.js), [src/bridge.js](src/bridge.js), [src/engine.js](src/engine.js), [src/telegram/theme-bridge.js](src/telegram/theme-bridge.js), and [src/popup.js](src/popup.js), and patched CrossPilot null-safety guards in `vendor/crosspilot/js/`.
- 2026-12-31 · `fix` · Fixed Telegram live progress bar fill (`width: <pct>%` + reset text-transform & icon-only theme button sizing in [src/telegram/styles.css](src/telegram/styles.css)/[src/telegram/content.js](src/telegram/content.js)), added restricted group/channel multi-select detection + inline `"Download (N)"` button inside WebA's bottom selection bar ([src/telegram/weba-batch.js](src/telegram/weba-batch.js)) and WebK fallback ([src/telegram/webk-batch.js](src/telegram/webk-batch.js)), and added `[CC]` quick-toggle & badges with persistent `downloadSubtitles` setting across [src/ui.js](src/ui.js), [src/popup.js](src/popup.js), [src/bridge.js](src/bridge.js), and [src/background.js](src/background.js).
- 2026-12-31 · `ui` · Consolidated all first-party UI surfaces ([src/popup.html](src/popup.html)/[src/popup.js](src/popup.js), [src/ui.js](src/ui.js), and `src/telegram/*`) onto a single zero-dep Neutral Utility design system ([src/shared/tokens.css](src/shared/tokens.css) + [src/shared/ui-core.js](src/shared/ui-core.js) with build-time Shadow DOM `:host` token injection, vendored Lucide SVG icons, WAI-ARIA Switch/Tabs/Toast/Popover primitives, unified `lgh_theme` storage, `12px` readable type floor, compact task cards, `Pause All`/`Clear Finished` bulk actions, A-B Looper close header, and theme-synced WebA floating bar).
- 2026-12-30 · `feat` · Added Telegram WebA (`/a/`) single & multi-select downloading in [src/telegram/weba-batch.js](src/telegram/weba-batch.js) (right-click `"Download"` / `"Download Selected (N)"` context menu + top selection bar `"Download (N)"` button for videos, photos, audio, and documents, with direct DOM URL capture & automatic MediaViewer fallback routed through [src/telegram/content.js](src/telegram/content.js)'s shared queue).
