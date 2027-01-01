---
type: object
cluster: bridge
universe: live
status: verified
path: bridge/process-manager.mjs
anchor: "export function createProcessManager("
public: true
depends_on:
  - src/shared/bridge-protocol.js
indirect_hits:
  - "Resolves N_M3U8DL_RE_PATH -> bridge/bin/ -> PATH (and optional ffmpeg)"
  - "Spawns N_m3u8DL-RE via child_process.spawn (never shell: true) behind maxConcurrent = 2 FIFO queue"
  - "Cleans up per-task tmpDir and terminates process trees on cancel/EOF"
does_not_hit:
  - src/muxer.js
  - src/ui.js
test_path: "tests/phase5-bridge.test.mjs"
last_verified: 2027-01-01
---

# Bridge Process Manager

Queued `N_m3u8DL-RE` binary resolver, filename sanitizer, dry-run formatter, and subprocess lifecycle manager (`bridge/process-manager.mjs`).

## Why this shape

Centralizing concurrency queueing (`maxConcurrent = 2`), strict `sanitizeSaveName()` validation, zero-shell `spawn()`, secret redaction across stdout/stderr, and Windows/POSIX tree termination prevents command injection, key leakage, and orphan CLI processes.

## Shape & constraints

- Never passes `shell: true` to `child_process.spawn` (enforced by `scripts/check.mjs`).
- Emits `{ type: "BINARY_NOT_FOUND", code: "BINARY_NOT_FOUND" }` when `N_m3u8DL-RE` cannot be resolved.
- Re-exports `sanitizeSaveName` and enforces `maxConcurrent = 2` FIFO queueing by default.

## Connected to

- **owns:** `resolveBinary`, `resolveFfmpeg`, `sanitizeSaveName`, `createProcessManager` (`dryRunDownload`, `spawnDownload`, `cancel`, `killAll`, `getCapabilities`).
- **owned-by:** Imported by `bridge/host.mjs`.
- **joins:** `bridge/protocol.mjs` (`src/shared/bridge-protocol.js`), `bridge/host.mjs`.
- **looks-like-but-is-not:** `src/engine.js` (in-browser JS segment downloader).

## Surfaces

| Surface | Role |
|---|---|
| `bridge/host.mjs` | Dispatches download, dry-run, ping, and cancel commands |
| `tests/phase5-bridge.test.mjs` | Verifies queueing, sanitization, redaction, and `BINARY_NOT_FOUND` |

## See

- Source: `bridge/process-manager.mjs`
