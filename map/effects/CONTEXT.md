# Change-Impact Index

Catalog of what to open before editing Mega Grab. For live reverse dependency lookups and diff-scoped signature checks, run:

```powershell
python -I map/_tools/impact.py <repo-relative-path>
git diff | python -I map/_tools/impact.py <repo-relative-path> --diff -
```

## Inside the repo ("if you are changing X, open these cards")

| If you change... | Open these cards (also inspect / update) | Does not hit |
|---|---|---|
| Add, rename, or remove any file in `src/` | [build-pipeline.md](../objects/build-release/build-pipeline.md) (`REQUIRED_RUNTIME_FILES`), [background.md](../objects/extension-core/background.md) (`syncDynamicContentScripts`, `injectFrameScripts`), [manifests.md](../objects/build-release/manifests.md), [repo-checker.md](../objects/build-release/repo-checker.md) | `src/muxer.js`, `src/popup.html` |
| `CH_TO_ISOLATED` / `CH_TO_MAIN` (`postMessage`) shapes | [bridge.md](../objects/extension-core/bridge.md), [stream-engine.md](../objects/capture-download/stream-engine.md), [player-bar.md](../objects/ui-surfaces/player-bar.md) | `src/muxer.js`, `src/popup.js`, `src/telegram/*` |
| `lgh:*` runtime messages | [background.md](../objects/extension-core/background.md), [bridge.md](../objects/extension-core/bridge.md), [popup.md](../objects/ui-surfaces/popup.md) | `src/muxer.js`, `src/telegram/webk-batch.js` |
| `lgh-proxy-stream` Port protocol or DNR headers | [background.md](../objects/extension-core/background.md), [bridge.md](../objects/extension-core/bridge.md), [stream-engine.md](../objects/capture-download/stream-engine.md), [stream-utils.md](../objects/capture-download/stream-utils.md) (`filterAllowedHeaders`) | `src/ui.js`, `src/popup.js`, `src/muxer.js` |
| `window.__LGH_MUXER__` API (`remuxTsToMp4`, `muxFmp4Tracks`) | [muxer.md](../objects/capture-download/muxer.md), [stream-engine.md](../objects/capture-download/stream-engine.md), [repo-checker.md](../objects/build-release/repo-checker.md) | `src/background.js`, `src/bridge.js`, `src/ui.js`, `src/popup.js` |
| `window.__LGH_UTILS__`, `__LGH_EMBEDS__`, or `__LGH_COURSES__` | [stream-utils.md](../objects/capture-download/stream-utils.md), [embed-extractors.md](../objects/capture-download/embed-extractors.md), [course-adapters.md](../objects/capture-download/course-adapters.md), [stream-engine.md](../objects/capture-download/stream-engine.md) | `src/muxer.js`, `src/telegram/*` |
| `storage.local` keys (`lgh_allowed_domains`, `lgh_settings`, `lgh_theme`) | [background.md](../objects/extension-core/background.md), [bridge.md](../objects/extension-core/bridge.md), [popup.md](../objects/ui-surfaces/popup.md), [telegram-theme-bridge.md](../objects/telegram/telegram-theme-bridge.md), [theme-settings-sync.md](../processes/theme-settings-sync.md) | `src/muxer.js`, `scripts/build.mjs` |
| Design tokens or shared UI primitives (`--lgh-*`, `window.__LGH_UI__`) | [design-system.md](../objects/ui-surfaces/design-system.md), [ui-core.md](../objects/ui-surfaces/ui-core.md), [player-bar.md](../objects/ui-surfaces/player-bar.md), [popup.md](../objects/ui-surfaces/popup.md), [popup-markup.md](../objects/ui-surfaces/popup-markup.md), [telegram-styles.md](../objects/telegram/telegram-styles.md), [build-pipeline.md](../objects/build-release/build-pipeline.md) | `src/engine.js`, `src/muxer.js` |
| Telegram WebK/WebA download queue or `tel-downloader:bridge` | [telegram-content.md](../objects/telegram/telegram-content.md), [telegram-webk-batch.md](../objects/telegram/telegram-webk-batch.md), [telegram-weba-batch.md](../objects/telegram/telegram-weba-batch.md), [telegram-media-download.md](../processes/telegram-media-download.md) | `src/engine.js`, `src/ui.js`, `src/muxer.js` |
| Bundled YouTube Downloader or CrossPilot integration | [youtube-crosspilot-boundary.md](../objects/extension-core/youtube-crosspilot-boundary.md), [firefox-chrome-shim.md](../objects/extension-core/firefox-chrome-shim.md), [background.md](../objects/extension-core/background.md), [manifests.md](../objects/build-release/manifests.md), [build-pipeline.md](../objects/build-release/build-pipeline.md) | `src/engine.js`, `src/telegram/*` |
| Version bump, permissions, or Chrome/Firefox manifest keys | [manifests.md](../objects/build-release/manifests.md), [build-pipeline.md](../objects/build-release/build-pipeline.md) (`MANIFEST_KEY_ORDER`), [repo-checker.md](../objects/build-release/repo-checker.md), [release-workflow.md](../objects/build-release/release-workflow.md), `package.json` | `src/*.js` |
| Native Messaging Bridge protocol, framing, or `N_m3u8DL-RE` CLI flags | [bridge-protocol.md](../objects/bridge/bridge-protocol.md), [bridge-client.md](../objects/bridge/bridge-client.md), [bridge-framing.md](../objects/bridge/bridge-framing.md), [bridge-process-manager.md](../objects/bridge/bridge-process-manager.md), [bridge-host.md](../objects/bridge/bridge-host.md), [background.md](../objects/extension-core/background.md), [popup.md](../objects/ui-surfaces/popup.md), [player-bar.md](../objects/ui-surfaces/player-bar.md), [bridge-download.md](../processes/bridge-download.md) | `src/muxer.js`, `src/telegram/*` |

## External consumers (outside the repository)

Verified with owner on 2026-12-31 (no external scripts, hooks, or sibling repos hardcode paths inside this tree):

- **Local browser unpacked loads:** Chrome/Edge Load Unpacked points to `dist/chrome/`; Firefox temporary add-on points to `dist/firefox/manifest.json`. Changing build output directories in [build-pipeline.md](../objects/build-release/build-pipeline.md) requires reloading those paths in the browser.
- **GitHub Actions & GitHub Releases:** [.github/workflows/release.yml](../../.github/workflows/release.yml) runs on branch `main` and `v*` tags, expects `npm run check`, `npm run pack`, `manifests/base.json` (`version`), and `dist/*.zip` + `dist/*.xpi` outputs.
