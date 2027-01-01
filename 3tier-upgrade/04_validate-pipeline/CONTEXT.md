# 04_validate-pipeline - tests, System Map cards, and full check

One job: add `tests/phase5-bridge.test.mjs`, extend `scripts/check.mjs`, publish verified `map/objects/bridge/*` and `map/processes/bridge-download.md` cards, update `CONTEXT.md`, and pass all checks and builds.

## Inputs
- Working (this run): `../03_wire-download-engine/check.md`
- Reference (every run): `../../map/_meta/schema.md`
- Reference (every run): `../../map/_templates/object.md`
- Reference (every run): `../../map/_templates/process.md`
- Reference (every run): `../../scripts/check.mjs`

Do NOT load: `reference/*`, `vendor/*`, or `dist/*`.

## Process
1. Verify `../03_wire-download-engine/check.md` begins with `pass`.
2. Write `tests/phase5-bridge.test.mjs` covering protocol validation, `buildN_m3u8DLArgs`, `redactArgs`/`redactString`, `formatShellCommand`, `parseProgressLine`, `MAX_FRAME_BYTES = 1048576` (`FRAME_TOO_LARGE`), `maxConcurrent = 2`, `sanitizeSaveName()`, `BINARY_NOT_FOUND`, key-leakage absence in `lgh_recent_downloads` & `src/shared/ledger.js`, and real stdio `bridge/host.mjs` subprocess round-trips.
3. Update `scripts/check.mjs` (syntax + trust audit for `bridge/*.mjs`, forbid `shell: true` in `bridge/process-manager.mjs`, add bridge contract symbols).
4. Add 5 object cards under `map/objects/bridge/` + `map/processes/bridge-download.md`, update `map/objects/CONTEXT.md`, `map/processes/CONTEXT.md`, `map/effects/CONTEXT.md`, card counts in `AGENTS.md` / `CONTEXT.md` / `map/AGENTS.md`, and `## Recent Changes` in `CONTEXT.md`.
5. Regenerate indexes (`python -I map/_tools/index.py map/objects/bridge` and `map/processes`) and run `node --test tests/*.test.mjs`, `npm run check`, `npm run build`, and `python -I map/_tools/budget.py`.

## Outputs
- `tests/phase5-bridge.test.mjs`
- Updated `scripts/check.mjs`, `map/objects/bridge/*`, `map/processes/bridge-download.md`, `map/effects/CONTEXT.md`, `AGENTS.md`, `CONTEXT.md`
- `check.md` beside this contract

## Check
Run `node --test tests/*.test.mjs`, `npm run check`, and `npm run build` from the workspace root; confirm 0 errors and write `pass` or `fail: <why>` to `3tier-upgrade/04_validate-pipeline/check.md`.
