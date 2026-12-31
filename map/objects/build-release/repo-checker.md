---
type: object
cluster: build-release
universe: live
status: verified
path: scripts/check.mjs
anchor: "const CONTRACT_SYMBOLS = ["
public: true
depends_on:
  - manifests/base.json
  - scripts/build.mjs
  - src/background.js
  - src/bridge.js
  - src/engine.js
  - src/muxer.js
  - src/ui.js
  - src/popup.js
  - src/shared/ui-core.js
  - src/shared/tokens.css
  - src/stream-utils.js
  - src/embed-extractors.js
  - src/courses/adapters.js
indirect_hits:
  - "Runs node --check across src/**/*.js and scripts/*.mjs"
  - "Verifies manifests/base.json vs package.json version parity and CONTEXT.md hygiene (## Recent Changes 1..8 bullets)"
  - "Invokes map/_tools/map_check.py and map/_tools/links.py (. --skip reference --skip vendor) via python3/python"
  - "Emits soft warning when src/ or manifests/ changes without updating CONTEXT.md or map/"
does_not_hit:
  - src/telegram/styles.css
  - vendor/crosspilot/html/offscreen.html
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Repository Sync & Integrity Checker

Automated validation gate (`npm run check` → `scripts/check.mjs`) verifying JS syntax, version parity, contract symbols, `CONTEXT.md` hygiene, and ICM System Map health (`map_check.py` + `links.py`).

## Why this shape

Without a fast pre-commit/CI gate, cross-world symbol renames (`CH_TO_ISOLATED`, `__LGH_MUXER__`, `lgh_theme`), version drift between `manifests/base.json` and `package.json`, or stale map anchors rot silently. Combining Node syntax/contract checks with `map/_tools/map_check.py` and `map/_tools/links.py` gives one single command (`npm run check`) for local work and CI.

## Shape & constraints

- `CONTRACT_SYMBOLS` guards critical cross-world identifiers; update it whenever a contract symbol is intentionally renamed or retired.
- `SKIP_DIRS` excludes `node_modules`, `dist`, `vendor`, `reference`, `_archive`, `_templates`, and `raw` from markdown link checks.
- Enforces `CONTEXT.md` `## Recent Changes` has 1..8 bullets and no fragile `#L<n>` line anchors.
- Delegates System Map card/anchor/link validation to `map/_tools/map_check.py` and `map/_tools/links.py`.

## Connected to

- **owns:** `npm run check` gate.
- **owned-by:** Repository QA and CI pipeline.
- **joins:** `.github/workflows/release.yml`, `map/_tools/map_check.py`, `map/_tools/links.py`, `CONTEXT.md`, `manifests/base.json`, `package.json`.
- **looks-like-but-is-not:** `scripts/build.mjs` (produces build output; `check.mjs` only validates).

## Surfaces

| Surface | Role |
|---|---|
| Local developer & agents | Mandatory check after any edit to `src/`, `manifests/`, `scripts/`, or `map/` |
| `.github/workflows/release.yml` | Blocking CI step before `npm run pack` |

## See

- Source: `scripts/check.mjs`
