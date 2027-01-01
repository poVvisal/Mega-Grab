# 3-Tier Bridge Upgrade — ICM Pipeline Context

Scoped 4-stage delivery pipeline for **Mega Grab → Node.js Native Messaging Bridge → `N_m3u8DL-RE`**. Full technical design: [PLAN.md](PLAN.md). Repo root: [../AGENTS.md](../AGENTS.md). System Map: [../map/AGENTS.md](../map/AGENTS.md).

## Pipeline Stages

Each stage has a `CONTEXT.md` contract and ends with a `check.md` verdict (`pass` or `fail: <reason>`). Do not advance past a stage whose `check.md` is missing or `fail`.

| Stage | Job | Contract |
|---|---|---|
| `01_extend-mega-grab` | Shared protocol, manifests, `bridge-client.js`, background/bridge relay, Popup & Player Bar UI | [01_extend-mega-grab/CONTEXT.md](01_extend-mega-grab/CONTEXT.md) |
| `02_build-bridge` | Native Messaging framing (`MAX_FRAME_BYTES = 1048576`), `process-manager.mjs` (`maxConcurrent = 2`, `sanitizeSaveName()`), `host.mjs`, `install-host.mjs` | [02_build-bridge/CONTEXT.md](02_build-bridge/CONTEXT.md) |
| `03_wire-download-engine` | `N_m3u8DL-RE` binary/ffmpeg discovery, stdout progress parser, stderr redaction, cancel/EOF cleanup | [03_wire-download-engine/CONTEXT.md](03_wire-download-engine/CONTEXT.md) |
| `04_validate-pipeline` | `tests/phase5-bridge.test.mjs`, `scripts/check.mjs`, `map/objects/bridge/*`, `map/processes/bridge-download.md`, full build & check | [04_validate-pipeline/CONTEXT.md](04_validate-pipeline/CONTEXT.md) |

## Non-Negotiable Invariants

- **Zero npm dependencies; pure ESM in `bridge/*.mjs`** (`package.json` has `"type": "module"`).
- **Single source of truth:** `src/shared/bridge-protocol.js` is shared between Chrome MV3, Firefox MV2, and `bridge/protocol.mjs`.
- **Security & DRM boundary:** Detect-only DRM policy preserved; optional user-entered `--key` lives in memory only, is redacted to `<REDACTED>` in `--dry-run`/logs, and is never persisted to `storage.local` or `src/shared/ledger.js`. No `cookies` permission added.
- **Live System Map stays authoritative:** Every new file in `src/` or `bridge/` gets a verified card under `map/objects/` before Stage 04 passes.
