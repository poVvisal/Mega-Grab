# CrossPilot System Map

Walkable graph of CrossPilot (`2.3.0_0/`): what the nouns are, how they move, and what else moves if you touch one. The extension files in `../` remain the source of truth; this map only cites them.

## Where things live

| Folder / File | What it holds |
|---|---|
| [CONTEXT.md](CONTEXT.md) | How to walk this map, universes (`live` / `leftover` / `ghost`), citation rules |
| [_meta/schema.md](_meta/schema.md) | Closed node types and status rules |
| `_templates/` | Card templates (`object.md`, `process.md`) |
| `_tools/` | `index.py` (regenerate `_index.md`) and `links.py` (verify links) |
| [objects/CONTEXT.md](objects/CONTEXT.md) | Noun clusters (`runtime/`, `ui/`, `content/`) |
| [processes/_index.md](processes/_index.md) | Verb cards (real cross-context flows) |
| [effects/CONTEXT.md](effects/CONTEXT.md) | Change-impact index ("if you change X, open these cards") |

## Route by question

| Question | Go to |
|---|---|
| What is noun X (manifest, worker, UI, content script)? | [objects/CONTEXT.md](objects/CONTEXT.md) |
| How does flow Y run? | [processes/_index.md](processes/_index.md) |
| What breaks if I change X? | [effects/CONTEXT.md](effects/CONTEXT.md) |

## Name collisions & terminology

| Term | Meaning in this codebase |
|---|---|
| **Sandbox** | Two distinct things: `html/sandbox.html` + `js/sandbox.js` (MV3 sandboxed page inside offscreen) vs. `js/content/sandbox-content.js` (content script runtime for sandboxed extensions) |
| **Bridge** | `js/content/bridge.js` — content-script/page messaging bridge |
