---
type: process
status: verified
consumes:
  - ../objects/ui-surfaces/popup.md
  - ../objects/ui-surfaces/player-bar.md
  - ../objects/extension-core/bridge.md
  - ../objects/extension-core/background.md
  - ../objects/bridge/bridge-protocol.md
produces:
  - ../objects/bridge/bridge-client.md
  - ../objects/bridge/bridge-host.md
  - ../objects/bridge/bridge-process-manager.md
  - ../objects/bridge/bridge-framing.md
indirect_hits:
  - "Native Messaging port com.megagrab.bridge (4-byte framed JSON, MAX_FRAME_BYTES = 1048576)"
  - "Local N_m3u8DL-RE child process writing into ~/Downloads/mega-grab/video (or bridgeSaveDir)"
  - "Redacted completion record in lgh_recent_downloads & src/shared/ledger.js (never stores keyMaterial)"
does_not_hit:
  - ../objects/capture-download/muxer.md
  - ../objects/telegram/telegram-content.md
---

# Local Bridge Download (`N_m3u8DL-RE`)

End-to-end optional external CLI handoff from Popup or Floating Player Bar through `src/background.js` and `bridge/host.mjs` into `N_m3u8DL-RE`, streaming live progress back into Mega Grab's unified task list.

## Input → Movement → Output

User clicks **Send to RE** (optionally entering an in-memory `--key`) on a detected stream in Popup or Player Bar. `src/background.js` validates the request via `src/shared/bridge-protocol.js`, dispatches it over `runtime.connectNative("com.megagrab.bridge")` to `bridge/host.mjs`, and `bridge/process-manager.mjs` queues (`maxConcurrent = 2`) and spawns `N_m3u8DL-RE` while streaming redacted progress back to the UI. On exit code 0, the file is saved into `~/Downloads/mega-grab/video` (or `lgh_settings.bridgeSaveDir`) and only redacted metadata is recorded in `lgh_recent_downloads` and `src/shared/ledger.js`.

## Why this shape

Browser extensions cannot spawn local binaries directly, and passing keys through persistent storage or shell strings risks leakage or injection. Native Messaging + `child_process.spawn` (no `shell: true`) + shared redaction/validation keeps key material strictly in memory while surfacing native CLI speed inside Mega Grab's existing UI.

## Steps

1. User clicks **Send to RE** in `src/popup.js` or `src/ui.js` (relayed via `src/bridge.js` → `lgh:bridge-download`).
2. `src/background.js` validates URL, headers, `sanitizeSaveName()`, and optional `keyMaterial` via `src/shared/bridge-protocol.js` (`globalThis.__LGH_BRIDGE_PROTO__`) and registers an `[RE]` task in `tabRegistry`.
3. `src/bridge-client.js` (`globalThis.__LGH_BRIDGE_CLIENT__`) opens or reuses `runtime.connectNative("com.megagrab.bridge")` and sends `DOWNLOAD_REQUEST`.
4. `bridge/host.mjs` decodes the 4-byte frame (`bridge/native-framing.mjs`, `MAX_FRAME_BYTES = 1048576`) and forwards to `bridge/process-manager.mjs` (`createProcessManager`).
5. `bridge/process-manager.mjs` checks `N_m3u8DL-RE` availability (emitting `BINARY_NOT_FOUND` if missing, which disables **Send to RE** with a setup link), queues beyond `maxConcurrent = 2`, spawns `N_m3u8DL-RE --auto-select --no-ansi-color`, scrubs stdout/stderr secrets, and streams `PROGRESS`/`DONE`/`ERROR`.
6. `src/background.js` broadcasts `lgh:task-updated` / `lgh:popup-task-updated` and on `DONE` persists secret-stripped metadata via `stripSecretsFromRecord()` into `lgh_recent_downloads` and `src/shared/ledger.js`.

## Surfaces

| Surface | Role |
|---|---|
| `src/popup.js` & `src/ui.js` | **Send to RE**, **Copy CLI**, `[RE]` progress cards, `BINARY_NOT_FOUND` disabled state + setup link |
| `bridge/host.mjs` & `bridge/process-manager.mjs` | Native Messaging stdio host and queued `N_m3u8DL-RE` runner |

## See

- Objects: [bridge-protocol.md](../objects/bridge/bridge-protocol.md), [bridge-client.md](../objects/bridge/bridge-client.md), [bridge-framing.md](../objects/bridge/bridge-framing.md), [bridge-process-manager.md](../objects/bridge/bridge-process-manager.md), [bridge-host.md](../objects/bridge/bridge-host.md)
- Source: `src/shared/bridge-protocol.js`, `src/bridge-client.js`, `bridge/host.mjs`, `bridge/process-manager.mjs`
