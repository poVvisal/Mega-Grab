---
type: object
cluster: bridge
universe: live
status: verified
path: bridge/native-framing.mjs
anchor: "export const MAX_FRAME_BYTES = 1048576"
public: true
depends_on: []
indirect_hits:
  - "Chrome/Firefox 4-byte UInt32LE Native Messaging wire framing over stdin/stdout"
  - "Rejects frames > MAX_FRAME_BYTES (1048576) with { type: 'ERROR', code: 'FRAME_TOO_LARGE' }"
does_not_hit:
  - src/engine.js
  - src/ui.js
test_path: "tests/phase5-bridge.test.mjs"
last_verified: 2027-01-01
---

# Native Messaging Framing

Pure Node `Buffer` encoder and streaming decoder for Chrome/Firefox 4-byte length-prefixed Native Messaging stdio frames (`bridge/native-framing.mjs`).

## Why this shape

Chrome and Firefox enforce a 1 MiB Native Messaging frame cap and deliver stdin bytes in arbitrary TCP/pipe chunks. Isolating length-prefix buffering and oversize rejection keeps `bridge/host.mjs` deterministic and directly testable.

## Shape & constraints

- Defines `MAX_FRAME_BYTES = 1048576`.
- Rejects oversize incoming or outgoing frames with `{ type: "ERROR", code: "FRAME_TOO_LARGE" }`.
- Zero external dependencies.

## Connected to

- **owns:** `MAX_FRAME_BYTES`, `encodeFrame`, `writeNativeMessage`, `createFrameDecoder`.
- **owned-by:** Imported by `bridge/host.mjs`.
- **joins:** `bridge/host.mjs`, `tests/phase5-bridge.test.mjs`.
- **looks-like-but-is-not:** `src/bridge.js` (`window.postMessage` channel).

## Surfaces

| Surface | Role |
|---|---|
| `bridge/host.mjs` | Reads/writes Native Messaging frames on stdin/stdout |

## See

- Source: `bridge/native-framing.mjs`
