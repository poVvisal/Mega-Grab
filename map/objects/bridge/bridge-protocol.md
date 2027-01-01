---
type: object
cluster: bridge
universe: live
status: verified
path: src/shared/bridge-protocol.js
anchor: "globalThis.__LGH_BRIDGE_PROTO__ ="
public: true
depends_on: []
indirect_hits:
  - "Shared between Chrome MV3 background, Firefox MV2 background, Popup, MAIN world UI, and Node.js bridge/protocol.mjs"
  - "MSG_TYPES (including BINARY_NOT_FOUND), buildN_m3u8DLArgs, redactArgs, sanitizeSaveName, parseProgressLine, stripSecretsFromRecord"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase5-bridge.test.mjs"
last_verified: 2027-01-01
---

# Bridge Protocol & CLI Formatter

Single-source-of-truth zero-dependency protocol schema, `N_m3u8DL-RE` CLI argument builder, secret redactor, filename sanitizer, and stdout progress parser (`src/shared/bridge-protocol.js`, exported as `globalThis.__LGH_BRIDGE_PROTO__`).

## Why this shape

Sharing one pure IIFE across extension contexts (Chrome MV3 `importScripts`, Firefox MV2 `background.scripts`, Popup, `MAIN` world) and Node.js ESM (`bridge/protocol.mjs`) guarantees that "Copy CLI", Native Messaging dispatch, and `--dry-run` redaction never drift apart.

## Shape & constraints

- Must stay strictly pure (no `chrome.*`, no DOM, no Node builtins, no `eval()`/`new Function()`).
- `sanitizeSaveName()` rejects `..`, `/`, `\`, control chars, and shell metacharacters.
- `redactArgs()`, `redactString()`, and `stripSecretsFromRecord()` ensure `--key` values and sensitive auth/cookie headers never leak into `--dry-run`, logs, `lgh_recent_downloads`, or `src/shared/ledger.js`.

## Connected to

- **owns:** `BRIDGE_HOST_NAME` (`com.megagrab.bridge`), `MSG_TYPES` (including `BINARY_NOT_FOUND`), `keyLines`, `buildN_m3u8DLArgs`, `redactArgs`, `shellQuote`, `formatShellCommand`, `parseProgressLine`, `sanitizeSaveName`.
- **owned-by:** Loaded by `src/background.js`, `manifests/firefox.json`, `src/popup.html`, and `bridge/protocol.mjs`.
- **joins:** `src/bridge-client.js`, `bridge/process-manager.mjs`, `bridge/host.mjs`, `src/popup.js`, `src/ui.js`.
- **looks-like-but-is-not:** `src/bridge.js` (`ISOLATED` content script relay, not the Native Messaging protocol schema).

## Surfaces

| Surface | Role |
|---|---|
| Extension & Bridge runtimes | Shared schema, arg assembly, redaction, and progress parsing |
| `tests/phase5-bridge.test.mjs` | Unit and leakage-boundary verification |

## See

- Source: `src/shared/bridge-protocol.js`
