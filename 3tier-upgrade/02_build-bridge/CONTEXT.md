# 02_build-bridge - build Node.js Native Messaging host

One job: implement the zero-dep ESM Native Messaging host, 1 MiB framing, queued process manager, `--http` dev flag, and cross-platform host installer under `bridge/`.

## Inputs
- Working (this run): `../01_extend-mega-grab/check.md`
- Working (this run): `../../src/shared/bridge-protocol.js`
- Reference (every run): `../CONTEXT.md`
- Reference (every run): `../PLAN.md`

Do NOT load: extension UI files (`src/ui.js`, `src/popup.js`), `src/telegram/*`, or `vendor/*`.

## Process
1. Verify `../01_extend-mega-grab/check.md` begins with `pass`.
2. Create `bridge/protocol.mjs` re-exporting `globalThis.__LGH_BRIDGE_PROTO__` from `../src/shared/bridge-protocol.js`.
3. Create `bridge/native-framing.mjs` exporting `MAX_FRAME_BYTES = 1048576` and rejecting oversize frames with `{ type: "ERROR", code: "FRAME_TOO_LARGE" }`.
4. Create `bridge/process-manager.mjs` with `sanitizeSaveName()` (rejecting `..`, `/`, `\`, control chars, shell metacharacters), `maxConcurrent = 2` FIFO queueing, `N_m3u8DL-RE` + `ffmpeg` resolution, `BINARY_NOT_FOUND` emission, `dryRunDownload()`, and `spawnDownload()` (never `shell: true`).
5. Create `bridge/host.mjs` (stdio Native Messaging default, `--dry-run`, and opt-in `127.0.0.1` `--http` dev mode with random bearer token) and `bridge/install-host.mjs` (Windows/macOS/Linux Chrome/Edge/Firefox installer + `--dry-run` + `--uninstall`).

## Outputs
- `bridge/protocol.mjs`, `bridge/native-framing.mjs`, `bridge/process-manager.mjs`, `bridge/host.mjs`, `bridge/install-host.mjs`
- `check.md` beside this contract

## Check
Run `node bridge/host.mjs --dry-run` with a sample key payload and verify `<REDACTED>` output with zero key leakage; run `node bridge/install-host.mjs --chrome-id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --browser=all --dry-run`; record `pass` or `fail: <why>` in `3tier-upgrade/02_build-bridge/check.md`.
