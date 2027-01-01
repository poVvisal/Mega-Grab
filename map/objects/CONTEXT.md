# Object Clusters

Nouns of Mega Grab, clustered by how an editor asks rather than raw folder depth. Open only the cluster `_index.md` you need.

| Cluster | Scope | Index |
|---|---|---|
| `capture-download` | HLS/MP4 interception, stream utilities, embed extractors, course adapters, TS/fMP4 muxer | [capture-download/_index.md](capture-download/_index.md) |
| `extension-core` | Background worker, `MAIN`↔`ISOLATED` bridge, Firefox MV2 shim, YouTube/CrossPilot vendor boundary | [extension-core/_index.md](extension-core/_index.md) |
| `ui-surfaces` | Shared Neutral Utility tokens, UI core primitives, Shadow DOM player bar, toolbar popup JS & markup | [ui-surfaces/_index.md](ui-surfaces/_index.md) |
| `telegram` | Telegram WebK/WebA content queue, WebK & WebA batch selection, theme bridge, overlay CSS | [telegram/_index.md](telegram/_index.md) |
| `build-release` | Base/Chrome/Firefox manifests, zero-dep builder/packager, sync checker, GitHub Release workflow | [build-release/_index.md](build-release/_index.md) |
| `bridge` | Shared Native Messaging protocol, extension bridge client, 4-byte framing, queued `N_m3u8DL-RE` process manager, host & installer | [bridge/_index.md](bridge/_index.md) |

## Check

Regenerate any cluster index after adding or renaming cards:

```powershell
python -I map/_tools/index.py map/objects/<cluster>
```
