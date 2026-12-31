---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/sandbox.js
---

# Sandbox VM

The MV3 sandboxed page (`html/sandbox.html` + `js/sandbox.js`) that executes installed Opera extension background/page logic inside a relaxed-CSP iframe.

## Why this shape

Declared under `sandbox.pages` in `manifest.json`, this page is exempt from extension CSP restrictions on `eval` / dynamic code, allowing third-party Opera extension bundles to run safely isolated from `chrome.*` privileges.

## Shape

- HTML shell: `html/sandbox.html` loads `js/sandbox.js` only.
- Isolation: runs inside `html/offscreen.html` (or UI iframe) and communicates outward over `postMessage` rather than direct `chrome.*` calls.
- Virtual pages: references `options.html` and virtual `read_zip.html` / `s.html` handlers.

Citations: `html/sandbox.html:1-9`, `js/sandbox.js` (`chrome.runtime`, `read_zip.html`)

## Connected to

- **owns:** none
- **owned-by:** [Offscreen Host](offscreen-host.md)
- **joins:** [Extension Manifest](manifest.md) (`sandbox.pages`, `web_accessible_resources`)
- **looks-like-but-is-not:** [Sandbox Content Runtime](../content/sandbox-content.md) (`sandbox.js` runs in `sandbox.html`; `sandbox-content.js` runs in web pages via `MAIN` world)

## If you change this

- **Hits:** [Offscreen Host](offscreen-host.md) `postMessage` contract and any installed Opera extension execution.
- **Does not hit:** [Theme Preload](../ui/theme-preload.md) or [Opera Store Content Script](../content/opera-store-script.md).

## Surfaces

| Surface | Role |
|---|---|
| [Offscreen Host](offscreen-host.md) | mounts & exchanges `postMessage` |
| [Options App](../ui/options-app.md) | references `sandbox.html` |

## See

- Source: [js/sandbox.js](../../../js/sandbox.js), [html/sandbox.html](../../../html/sandbox.html)
