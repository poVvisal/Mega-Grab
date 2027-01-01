# 03_wire-download-engine - harden N_m3u8DL-RE lifecycle and parsing

One job: harden `N_m3u8DL-RE` stdout progress parsing, secret redaction across stdout/stderr, cancellation, timeout, temp-dir cleanup, and host EOF process-tree teardown.

## Inputs
- Working (this run): `../02_build-bridge/check.md`
- Working (this run): `../../src/shared/bridge-protocol.js`
- Working (this run): `../../bridge/process-manager.mjs`
- Working (this run): `../../bridge/host.mjs`
- Reference (every run): `../CONTEXT.md`
- Reference (every run): `../PLAN.md`

Do NOT load: `src/telegram/*`, `src/muxer.js`, or `vendor/*`.

## Process
1. Verify `../02_build-bridge/check.md` begins with `pass`.
2. Verify `parseProgressLine()` handles real `N_m3u8DL-RE` output variants (percent, speed, ETA, muxing/decrypting phases) and throttles/coalesces noisy chunks cleanly.
3. Verify every stdout/stderr event emitted by `bridge/process-manager.mjs` scrubs active task keys and auth tokens via `redactString()`.
4. Verify `cancel(taskId)` handles both `queued` and `running` jobs (Windows `taskkill /T /F` fallback + POSIX `SIGTERM`/`SIGKILL`), cleans up `tmpDir`, and `killAll()` tears down active children on host `stdin` EOF / `SIGINT` / `SIGTERM`.
5. Verify `ENOENT` / missing binary emits `{ type: "BINARY_NOT_FOUND", code: "BINARY_NOT_FOUND" }` and non-zero exits emit structured `{ type: "ERROR", code: "PROCESS_FAILED", exitCode }`.

## Outputs
- Hardened `src/shared/bridge-protocol.js`, `bridge/process-manager.mjs`, `bridge/host.mjs`
- `check.md` beside this contract

## Check
Execute mock-binary lifecycle checks (streaming progress → `DONE`, mid-flight `CANCEL_REQUEST`, `maxConcurrent = 2` queueing, abnormal exit code, and `BINARY_NOT_FOUND`); record `pass` or `fail: <why>` in `3tier-upgrade/03_wire-download-engine/check.md`.
