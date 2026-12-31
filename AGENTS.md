# lemme-grab-hls — Agent Entry

Universal Chrome/Edge Manifest V3 media downloader combining opt-in HLS/MP4 prefetching & TS-to-MP4 remuxing, Telegram WebK media downloading (`src/telegram/`), and Addoncrop YouTube Downloader via an embedded CrossPilot MV2 sandbox (`vendor/`). Zero npm dependencies; Node.js 18+ builds `dist/chrome/`.

## Map

| Location | Role | Read when |
|---|---|---|
| [CONTEXT.md](CONTEXT.md) | Repo map, cross-world contracts, change-impact table, recent changes | Before editing any file in `src/`, `manifests/`, or `scripts/` |
| [README.md](README.md) | User-facing overview, install, and build docs | Updating user docs or release notes |
| `src/` | Extension runtime source (HLS `MAIN`/`ISOLATED`, Telegram `src/telegram/`, background worker, unified popup) | Editing extension behavior (pick only the target file from [CONTEXT.md](CONTEXT.md)) |
| `vendor/` | Embedded CrossPilot runtime (`vendor/crosspilot/`) and Addoncrop YouTube Downloader (`vendor/youtube-downloader/`) | Updating the bundled YouTube Downloader or CrossPilot bridge |
| `manifests/` | `base.json` + `chrome.json` overrides merged into `manifest.json` | Changing permissions, version, icons, or Chrome-specific keys |
| `scripts/` | `build.mjs` (zero-dep builder/packager) and `check.mjs` (sync & integrity checker) | Changing build targets, packaging, or repo checks |
| `.github/workflows/release.yml` | CI check, build, checksum, and GitHub Release publishing | Changing CI or release behavior |

## Route by task

- **Stream detection, prefetching, caching, downloading, or HLS parsing** → read [CONTEXT.md](CONTEXT.md) then `src/engine.js`.
- **MPEG-TS → MP4 remuxing or fMP4 dual-track merging** → read [CONTEXT.md](CONTEXT.md) then `src/muxer.js`.
- **In-page floating pill or draggable downloads card** → read [CONTEXT.md](CONTEXT.md) then `src/ui.js`.
- **Telegram WebK downloader** → read [CONTEXT.md](CONTEXT.md) then `src/telegram/content.js`, `src/telegram/webk-batch.js`, and `src/telegram/theme-bridge.js`.
- **Toolbar popup UI, theme toggle, domain allowlist, or context cards** → read [CONTEXT.md](CONTEXT.md) then `src/popup.html` and `src/popup.js`.
- **Cross-world relay, CORS/Referer proxy, or YouTube auto-seeding** → read [CONTEXT.md](CONTEXT.md) then `src/bridge.js` and `src/background.js`.
- **Permissions, version bump, or Chrome target config** → read `manifests/` (`base.json`, `chrome.json`) and [CONTEXT.md](CONTEXT.md).
- **Add, rename, or remove a file in `src/`** → update `scripts/build.mjs` (`REQUIRED_RUNTIME_FILES`) and `src/background.js` (`syncDynamicContentScripts`, `injectFrameScripts`).

## Quick checks

```powershell
npm run check
npm run build
```

## Boundaries

- After changing `src/`, `manifests/`, or `scripts/`, update [CONTEXT.md](CONTEXT.md) (`## Recent Changes` and any affected contracts/symbols) and run `npm run check`.
- Do not slurp all of `src/`. Open only the file(s) routed by [CONTEXT.md](CONTEXT.md).
- Keep `AGENTS.md` a small router (<60 lines). Put architecture details and contracts in [CONTEXT.md](CONTEXT.md).
- Ignore `.agents/`, `.claude/`, and `skills-lock.json` — local agent tooling, not part of the extension.
- `dist/` is generated build output (gitignored); never edit files inside `dist/`.
