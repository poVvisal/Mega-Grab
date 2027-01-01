# Processes

Verbs of Mega Grab: the five repeatable cross-world runtime and build/release flows. Index: [_index.md](_index.md).

| Process | Movement |
|---|---|
| [opt-in-injection.md](opt-in-injection.md) | Domain allowlist toggle → dynamic script registration + iframe injection + `lgh:frame-init` handshake |
| [stream-capture-download.md](stream-capture-download.md) | Media capture/extract → pair/group → `lgh-proxy-stream` fetch → remux → `Downloads/mega-grab/` routing |
| [telegram-media-download.md](telegram-media-download.md) | WebK/WebA single & multi-select capture → MediaViewer fallback → shared download queue & folder save |
| [theme-settings-sync.md](theme-settings-sync.md) | Unified `lgh_theme` & `lgh_settings` propagation across popup, player bar, engine, and Telegram |
| [build-and-release.md](build-and-release.md) | Manifest merge, Shadow DOM token compile, YouTube bundle pack, `npm run check`, Chrome/Firefox release |
| [bridge-download.md](bridge-download.md) | Stream detect → **Send to RE** → `background.js` → Native Messaging `bridge/host.mjs` → `N_m3u8DL-RE` → live `[RE]` task card |

## Check

Regenerate [_index.md](_index.md) after adding or renaming process cards:

```powershell
python -I map/_tools/index.py map/processes
```
