# Mega Grab — Agent Entry

Universal Chrome/Edge (MV3) and Firefox 128+ (MV2) media downloader combining opt-in HLS/MP4 prefetching & TS/fMP4 remuxing, Telegram WebK/WebA downloading (`src/telegram/`), and Addoncrop YouTube Downloader (`vendor/`). Zero npm dependencies; Node.js 18+ builds `dist/chrome/` and `dist/firefox/`.

## Map

| Location | Role | Read when |
|---|---|---|
| [CONTEXT.md](CONTEXT.md) | L1 architecture overview, recent changes, build & check commands | Orientation at session start |
| [map/AGENTS.md](map/AGENTS.md) | System Map L0 catalog (42 object cards, 6 processes, name collisions) | Before editing any file in `src/`, `bridge/`, `manifests/`, `scripts/`, or CI |
| [map/effects/CONTEXT.md](map/effects/CONTEXT.md) | Change-impact index & external consumers | Before modifying shared contracts, manifests, or files |
| [3tier-upgrade/CONTEXT.md](3tier-upgrade/CONTEXT.md) | Scoped 4-stage ICM delivery pipeline (`Extension → Bridge → N_m3u8DL-RE`) | Executing or auditing the 3-tier bridge upgrade |
| [README.md](README.md) | User-facing overview, install, and build docs | Updating user docs or release notes |
| `src/` | First-party extension runtime (HLS/MP4 `MAIN`/`ISOLATED`, shared UI, Telegram WebK/WebA, background, popup) | Open only the target card + source slice routed by [map/AGENTS.md](map/AGENTS.md) |
| `bridge/` | Local Node.js 18+ Native Messaging Bridge & `N_m3u8DL-RE` process manager | Editing the local bridge host, installer, or CLI runner |
| `vendor/` | Third-party CrossPilot MV2 sandbox (`vendor/crosspilot/`) & Addoncrop YouTube Downloader (`vendor/youtube-downloader/`) | Updating bundled YouTube integration (see [youtube-crosspilot-boundary.md](map/objects/extension-core/youtube-crosspilot-boundary.md)) |
| `manifests/` | `base.json` + `chrome.json` (MV3) + `firefox.json` (MV2) overrides | Changing permissions, version, icons, or browser targets |
| `scripts/` | `build.mjs` (zero-dep builder/packager) and `check.mjs` (syntax, parity, symbols, ICM map checks) | Changing build targets, packaging, or verification checks |

## Route by task

- **What is X / which file owns Y?** → [map/objects/CONTEXT.md](map/objects/CONTEXT.md) → cluster `_index.md` → object card.
- **How does a cross-world flow work?** → [map/processes/CONTEXT.md](map/processes/CONTEXT.md).
- **What does changing `<path>` hit?** → `python -I map/_tools/impact.py <path>` or [map/effects/CONTEXT.md](map/effects/CONTEXT.md).
- **Add, rename, or remove a file in `src/`** → update [scripts/build.mjs](scripts/build.mjs) (`REQUIRED_RUNTIME_FILES`), [src/background.js](src/background.js) (`syncDynamicContentScripts`, `injectFrameScripts`), and the matching card under `map/objects/`.

## Quick checks

```powershell
npm run check
npm run build
```

## Boundaries

- **3-tier read rule:** never slurp `src/` or `map/objects/`. For files >500 lines (`engine.js`, `ui.js`, `muxer.js`, `background.js`, `popup.js`, `telegram/*.js`), grep by the card's `anchor:` first and read only the needed window.
- After editing `src/`, `manifests/`, or `scripts/`, update the affected card (`anchor`, `depends_on`, `last_verified`), append to `## Recent Changes` in [CONTEXT.md](CONTEXT.md), and run `npm run check`.
- Keep `AGENTS.md` a small router (<60 lines); `CLAUDE.md` and `GEMINI.md` are one-line pointers here.
- `reference/2.3.0_0/` is `leftover` (unpacked CrossPilot reference) — excluded from builds and map checks.
- Ignore `.agents/`, `.claude/`, and `skills-lock.json` (local agent tooling). Never edit files inside `dist/` (gitignored build output).
