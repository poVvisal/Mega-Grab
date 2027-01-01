# Mega Grab — System Map Entry

Walkable edit graph for Mega Grab (`mega-grab`): 42 object cards across 6 clusters, 6 cross-world process cards, and a change-impact index. Repo entry: [../AGENTS.md](../AGENTS.md).

## Where things live

| Location | Role |
|---|---|
| [CONTEXT.md](CONTEXT.md) | How to walk this map, universe definitions, 3-tier read rule, diff-scoped audit |
| [_meta/schema.md](_meta/schema.md) | Closed node types (`object`, `process`), frontmatter contract, cluster rules |
| [objects/CONTEXT.md](objects/CONTEXT.md) | Nouns: 6 clusters (`capture-download`, `extension-core`, `ui-surfaces`, `telegram`, `build-release`, `bridge`) |
| [processes/CONTEXT.md](processes/CONTEXT.md) | Verbs: 6 cross-world runtime & release flows |
| [effects/CONTEXT.md](effects/CONTEXT.md) | Change-impact index ("if changing X, open these cards") + external consumers |
| `_templates/` | Blank starters (`object.md`, `process.md`) — copy, never write from scratch |
| `_tools/` | Verification & query scripts (`map_check.py`, `impact.py`, `links.py`, `index.py`, `budget.py`, `viz.py`) |

## Name collisions (product language vs code)

| Product term | Code / storage / file name |
|---|---|
| Mega Grab (brand) | Legacy internal prefix `lgh_*` / `lgh:*` / `__LGH_*__` (retained for storage & message compatibility) |
| Floating Player Bar | `src/ui.js` (`lgh-universal-bar-host` open Shadow DOM, top frame only) |
| HLS / MP4 Downloader | `src/engine.js` (`MAIN` world interceptor, prefetcher, and downloader) |
| Telegram Downloader | `tel-downloader:*` / `tmd:*` symbols in `src/telegram/*` (WebK `/k/` + WebA `/a/`) |
| YouTube Downloader | Bundled Addoncrop guest (`vendor/youtube-downloader/`) seeded via CrossPilot (`vendor/crosspilot/`, Chrome) or native MV2 scripts (Firefox) |
| Sort into `mega-grab/` folders | `lgh_settings.organizeFolders` + `downloads.onDeterminingFilename` in `src/background.js` |
| Local Bridge (`Send to RE`) | `com.megagrab.bridge` Native Messaging host (`bridge/host.mjs` + `src/bridge-client.js` + `src/shared/bridge-protocol.js`) |

## Route by task

| If you are... | Open |
|---|---|
| Asking "what is X?" | [objects/CONTEXT.md](objects/CONTEXT.md) → cluster `_index.md` → card |
| Tracing a cross-world flow | [processes/CONTEXT.md](processes/CONTEXT.md) → process card |
| About to edit a file or contract | [effects/CONTEXT.md](effects/CONTEXT.md) or run `python -I map/_tools/impact.py <path>` |
| Auditing a diff or PR | `git diff \| python -I map/_tools/impact.py <path> --diff -` (see [CONTEXT.md](CONTEXT.md)) |
| Verifying map health | `python -I map/_tools/map_check.py` and `python -I map/_tools/links.py . --skip reference --skip vendor` |
