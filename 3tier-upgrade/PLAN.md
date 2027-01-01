# Practical Upgrade Plan: Mega Grab + Bridge + `N_m3u8DL-RE`

Approved architectural blueprint for Mega Grab's optional 3-tier local download path (**Extension → Node.js Native Messaging Bridge → `N_m3u8DL-RE`**). Stage contracts live in [CONTEXT.md](CONTEXT.md).

## 1. Real Mega Grab Architecture & Constraints

- **Dual-browser build:** Chrome/Edge MV3 (`manifests/base.json` + `manifests/chrome.json`) and Firefox 128+ MV2 (`manifests/firefox.json`), built by `scripts/build.mjs` with zero npm dependencies.
- **ESM repo + classic browser scripts:** `package.json` uses `"type": "module"`. First-party `src/*.js` attach `globalThis.__LGH_*__` globals; `bridge/*.mjs` uses pure ESM and shares `src/shared/bridge-protocol.js` directly.
- **Existing runtime surfaces:** `MAIN` (`engine.js`, `dash.js`, `muxer.js`, `ui.js`) ↔ `ISOLATED` (`bridge.js`) ↔ `background.js` ↔ `popup.js` + `shared/ledger.js`.
- **Existing ICM System Map:** Verified nouns/verbs/effects live in [../map/AGENTS.md](../map/AGENTS.md) and are enforced by `npm run check`.

## 2. Target 3-Tier Design

- **Role:** Optional external engine (**Send to RE** + **Copy CLI**) alongside Mega Grab's built-in browser engine (which remains default).
- **Transport:** Native Messaging (`com.megagrab.bridge`, `nativeMessaging` permission in both Chrome MV3 and Firefox MV2) via 4-byte length-prefixed JSON (`MAX_FRAME_BYTES = 1048576`, rejecting oversize frames with `{ type: "ERROR", code: "FRAME_TOO_LARGE" }`), plus an opt-in `--http` debug server bound strictly to `127.0.0.1` with a per-launch bearer token.
- **Binary & CLI defaults:** Resolve `N_M3U8DL_RE_PATH` → `bridge/bin/N_m3u8DL-RE(.exe)` → `PATH` (emit `BINARY_NOT_FOUND` if absent; disable **Send to RE** with setup link in Popup & Player Bar). Always pass `--auto-select --no-ansi-color`, map `lgh_settings.remuxMp4` (`-M format=mp4` if `ffmpeg` exists) and `lgh_settings.downloadSubtitles` (`-ss all`), default `--save-dir` to `~/Downloads/mega-grab/video`, queue excess jobs with `maxConcurrent = 2`, and validate filenames with `sanitizeSaveName()`.
- **Security & DRM boundary:** Detect-only DRM policy (`detectManifestDrm` / `detectMp4Drm`). Captured allowlisted headers only (no `cookies` permission). Optional user-entered `--key` lives in memory only, is redacted as `<REDACTED>` in `--dry-run`/logs, and is never written to `storage.local` or `src/shared/ledger.js`.

## 3. Staged Execution

1. [01_extend-mega-grab/CONTEXT.md](01_extend-mega-grab/CONTEXT.md) — Shared protocol, manifests, `bridge-client.js`, background/bridge relay, Popup & Player Bar UI.
2. [02_build-bridge/CONTEXT.md](02_build-bridge/CONTEXT.md) — `bridge/protocol.mjs`, `native-framing.mjs`, `process-manager.mjs`, `host.mjs`, `install-host.mjs`.
3. [03_wire-download-engine/CONTEXT.md](03_wire-download-engine/CONTEXT.md) — Stdout progress parsing, secret scrubbing, cancellation/timeout, temp-dir and EOF cleanup.
4. [04_validate-pipeline/CONTEXT.md](04_validate-pipeline/CONTEXT.md) — `tests/phase5-bridge.test.mjs`, `scripts/check.mjs`, `map/objects/bridge/*`, `map/processes/bridge-download.md`, full build & check.
