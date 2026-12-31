# YouTube Video Downloader (`17.9.13`, CrossPilot)

Unpacked Manifest V2 extension (Addoncrop YouTube Video Downloader) running under CrossPilot (`reference/2.3.0_0`).

## Where things live

| Path | What it holds |
|---|---|
| `manifest.json` | MV2 extension manifest (permissions, content scripts, background scripts, CSP) |
| `js/` | Webpack/minified runtime, background, vendor, and content bundles |
| `popup.html`, `options.html`, `diagnostics.html` | Extension UI HTML entrypoints |
| `css/`, `icons/`, `images/`, `_locales/`, `extras/` | Styles, assets, i18n strings, and peripheral features |
| [map/AGENTS.md](map/AGENTS.md) | System map entry (nouns, processes, and change-impact index) |

## Route by what you need

| If you need to | Go to |
|---|---|
| understand architecture, YouTube extraction, or what a change hits | [map/AGENTS.md](map/AGENTS.md) |
| inspect extension permissions or entrypoints | [manifest.json](manifest.json) |
