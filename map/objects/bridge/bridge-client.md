---
type: object
cluster: bridge
universe: live
status: verified
path: src/bridge-client.js
anchor: "globalThis.__LGH_BRIDGE_CLIENT__ ="
public: true
depends_on:
  - src/shared/bridge-protocol.js
indirect_hits:
  - "runtime.connectNative('com.megagrab.bridge') port lifecycle"
  - "Tracks BINARY_NOT_FOUND and BRIDGE_NOT_INSTALLED status for Popup & Player Bar"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2027-01-01
---

# Extension Bridge Client

Background-context Native Messaging Port manager (`src/bridge-client.js`, exported as `globalThis.__LGH_BRIDGE_CLIENT__`) connecting Mega Grab to `com.megagrab.bridge`.

## Why this shape

Chrome MV3 service workers suspend when idle. Lazy-connecting `runtime.connectNative` on demand and disconnecting after an idle grace window once active tasks finish keeps MV3 lifecycle clean while still streaming real-time progress events for running downloads.

## Shape & constraints

- Requires `"nativeMessaging"` permission in `manifests/base.json` and `manifests/firefox.json`.
- Never persists keys or headers; forwards payloads in memory over the native port and propagates `BINARY_NOT_FOUND` / `BRIDGE_NOT_INSTALLED` status to `src/background.js`.

## Connected to

- **owns:** `ping`, `dryRun`, `dispatchDownload`, `cancelTask`, `getStatus`, `getActiveCount`.
- **owned-by:** Loaded by `src/background.js` (Chrome MV3) and `manifests/firefox.json` (Firefox MV2).
- **joins:** `src/shared/bridge-protocol.js`, `src/background.js`, `bridge/host.mjs`.
- **looks-like-but-is-not:** `src/bridge.js` (`MAIN`↔`ISOLATED` page relay).

## Surfaces

| Surface | Role |
|---|---|
| `src/background.js` | Dispatches `lgh:bridge-ping`, `lgh:bridge-download`, and `lgh:bridge-cancel` |
| `bridge/host.mjs` | Native Messaging stdio peer |

## See

- Source: `src/bridge-client.js`
