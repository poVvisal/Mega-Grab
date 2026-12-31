# Mega Grab — How to Walk This System Map

Entry catalog: [AGENTS.md](AGENTS.md). Schema: [_meta/schema.md](_meta/schema.md).

## Universes

| Universe | Meaning | Examples in this repo |
|---|---|---|
| **live** | Active code/config in force; implement and cite against these | `src/`, `manifests/`, `scripts/`, `.github/workflows/release.yml`, `vendor/` integration boundary |
| **leftover** | Present on disk, outside the active build/runtime; do not edit unless explicitly scoped | `reference/2.3.0_0/` (unpacked CrossPilot 2.3.0 reference snapshot) |
| **ghost** | Planned or documented but not wired; never implement against these | None currently |

## Reading protocol (3-tier rule & token budget)

Keep any editing step (entry + contract + cards + code slices) under ~8,000 tokens. Never slurp `map/objects/` or `src/`.

1. **Under ~200 lines**: read the source file directly (`src/shared/tokens.css`, `src/firefox-chrome-shim.js`, `src/telegram/theme-bridge.js`, `manifests/*.json`, `.github/workflows/release.yml`).
2. **200–500 lines**: search by symbol anchor first when targeting one function (`src/bridge.js`, `src/embed-extractors.js`, `src/courses/adapters.js`, `src/shared/ui-core.js`, `scripts/build.mjs`, `scripts/check.mjs`).
3. **500+ lines**: **grep-first mandatory** — locate the card's `anchor:` with `rg -n` and read only the target window (`src/engine.js`, `src/ui.js`, `src/muxer.js`, `src/background.js`, `src/popup.js`, `src/popup.html`, `src/stream-utils.js`, `src/telegram/content.js`, `src/telegram/webk-batch.js`, `src/telegram/weba-batch.js`, `src/telegram/styles.css`).

## Diff-scoped change audit

Run from the repository root:

```powershell
# Reverse impact lookup for any path or symbol
python -I map/_tools/impact.py src/bridge.js

# Diff-scoped signature gate
git diff | python -I map/_tools/impact.py src/bridge.js --diff -

# Regenerate a cluster index after adding/renaming cards
python -I map/_tools/index.py map/objects/<cluster>

# Validate cards, anchors, links, and token budget
python -I map/_tools/map_check.py
python -I map/_tools/links.py . --skip reference --skip vendor
python -I map/_tools/budget.py CONTEXT.md
```

## Check

`npm run check` runs Node syntax/parity/symbol checks plus `map/_tools/map_check.py` (writes [check.md](check.md)) and `map/_tools/links.py`.
