# System Map Rules & How to Walk

## Universes

| Universe | Meaning |
|---|---|
| **live** | In force in `2.3.0_0`. Implement and cite against these. |
| **leftover** | Still present on disk, no longer on the main path. Touch only if that path is in scope. |
| **ghost** | Named or referenced, not wired. Do not implement against these. |

## Citation rule (minified JS)

`../js/*.js` files are minified bundles (1–27 lines each) kept untouched on disk. Cite them by relative file path plus the exact symbol, message type, storage key, or Chrome API call (e.g., `` `js/background.js` (`chrome.offscreen.createDocument`) ``).

## Walk order

1. Start at [AGENTS.md](AGENTS.md) for terminology and routing.
2. Open [objects/CONTEXT.md](objects/CONTEXT.md) -> `<cluster>/_index.md` -> one card.
3. Never load all cards in `objects/` at once; read only the card(s) your change touches.
