# CrossPilot (`2.3.0_0`)

Chrome MV3 extension (`CrossPilot`: "Install Opera extensions in Chrome in a sandboxed environment").

## Where things live

| Path | What it holds |
|---|---|
| `manifest.json` | MV3 extension manifest (permissions, entrypoints, CSP/sandbox) |
| `html/` | Extension HTML entrypoints (`options`, `popup`, `side-panel`, `page`, `offscreen`, `sandbox`) |
| `js/` | Minified runtime & UI bundles (`background.js`, `options.js`, `content/`, etc.) |
| `css/`, `images/`, `_locales/` | Stylesheets, icons, and i18n strings |
| `_metadata/` | Chrome Web Store verification hashes |
| `map/` | System map (nouns, processes, and change-impact index) |

## Route by what you need

| If you need to | Go to |
|---|---|
| understand how the extension works or what a change hits | [map/AGENTS.md](map/AGENTS.md) |
| inspect extension permissions or entrypoints | [manifest.json](manifest.json) |
