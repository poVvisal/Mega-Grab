# 01_extend-mega-grab - wire shared protocol and extension UI

One job: add `src/shared/bridge-protocol.js`, `src/bridge-client.js`, `nativeMessaging` permissions, background/bridge relay, and Popup + Player Bar "Send to RE" / "Copy CLI" / `[RE]` task UI.

## Inputs
- Reference (every run): `../CONTEXT.md`
- Reference (every run): `../PLAN.md`
- Reference (every run): `../../map/objects/extension-core/background.md`
- Reference (every run): `../../map/objects/extension-core/bridge.md`
- Reference (every run): `../../map/objects/ui-surfaces/player-bar.md`
- Reference (every run): `../../map/objects/ui-surfaces/popup.md`

Do NOT load: `src/telegram/*`, `vendor/*`, `reference/*`, or full >500-line source files without grepping anchors first.

## Process
1. Create `src/shared/bridge-protocol.js` (`globalThis.__LGH_BRIDGE_PROTO__`) with message constants (including `BINARY_NOT_FOUND`), `normalizeKeyMaterial`, `validateDownloadRequest`, `buildN_m3u8DLArgs`, `redactArgs`, `redactString`, `formatShellCommand`, and `parseProgressLine`.
2. Create `src/bridge-client.js` (`globalThis.__LGH_BRIDGE_CLIENT__`) wrapping `runtime.connectNative("com.megagrab.bridge")` with lazy connect, `ping`, `dryRun`, `dispatchDownload`, and `cancelTask`.
3. Add `"nativeMessaging"` to `manifests/base.json` and `manifests/firefox.json`, load protocol/client in Chrome MV3 `background.js` (`importScripts`) and Firefox MV2 `background.scripts`, and add `"shared/bridge-protocol.js"` + `"bridge-client.js"` to `scripts/build.mjs` (`REQUIRED_RUNTIME_FILES`).
4. Wire `lgh:bridge-ping`, `lgh:bridge-download`, and `lgh:bridge-cancel` through `src/background.js` and `src/bridge.js`, ensuring keys are never written to `lgh_recent_downloads` or `src/shared/ledger.js`.
5. Add **Send to RE** (with optional in-memory `--key` field, disabled with setup link on `BINARY_NOT_FOUND`), **Copy CLI**, unified `[RE]` task cards, and Popup Settings Bridge test + `bridgeSaveDir` in `src/ui.js`, `src/popup.html`, and `src/popup.js`.

## Outputs
- `src/shared/bridge-protocol.js`
- `src/bridge-client.js`
- Updated `manifests/base.json`, `manifests/firefox.json`, `src/background.js`, `src/bridge.js`, `src/ui.js`, `src/popup.html`, `src/popup.js`, `scripts/build.mjs`
- `check.md` beside this contract

## Check
Run `npm run check` and `npm run build` from the workspace root; confirm zero syntax/trust-audit/manifest errors and write `pass` or `fail: <why>` to `3tier-upgrade/01_extend-mega-grab/check.md`.
