---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/offscreen.js
---

# Offscreen Host

The hidden MV3 offscreen document (`html/offscreen.html` + `js/offscreen.js`) that mounts `html/sandbox.html` in an iframe and relays messages between `chrome.runtime` and the sandbox.

## Why this shape

An MV3 service worker has no DOM to embed a sandboxed `<iframe>`, while `sandbox.html` has no access to `chrome.*` extension APIs. `offscreen.js` bridges that gap.

## Shape

- HTML shell: `html/offscreen.html` loads `js/offscreen.js` only.
- Sandbox mounting: constructs `sandbox.html?page=...` URLs with query parameters and embeds them in an iframe.
- Relay: listens on `chrome.runtime.onMessage.addListener` and forwards payloads via `window.postMessage(e, "*", t)` to/from the sandbox iframe.

Citations: `html/offscreen.html:1-9`, `js/offscreen.js` (`chrome.runtime.onMessage.addListener`, `sandbox.html?page=`, `postMessage`)

## Connected to

- **owns:** [Sandbox VM](sandbox-vm.md) iframe instance(s)
- **owned-by:** [Background Service Worker](background-worker.md)
- **joins:** [Extension Manifest](manifest.md) (`offscreen` permission)
- **looks-like-but-is-not:** [Sandbox VM](sandbox-vm.md) (`offscreen.js` is the privileged host wrapper; `sandbox.js` is the isolated VM inside the iframe)

## If you change this

- **Hits:** [Sandbox VM](sandbox-vm.md) initialization and `postMessage` protocol, [Background Service Worker](background-worker.md) offscreen RPCs.
- **Does not hit:** [Opera Store Content Script](../content/opera-store-script.md) or [Popup UI](../ui/popup.md) directly.

## Surfaces

| Surface | Role |
|---|---|
| [Background Service Worker](background-worker.md) | creates & sends `chrome.runtime` messages |
| [Sandbox VM](sandbox-vm.md) | hosts iframe & exchanges `postMessage` |

## See

- Source: [js/offscreen.js](../../../js/offscreen.js), [html/offscreen.html](../../../html/offscreen.html)
