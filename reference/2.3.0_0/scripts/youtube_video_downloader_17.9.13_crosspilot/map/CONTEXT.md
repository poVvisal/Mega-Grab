# System Map Rules & How to Walk

## Universes

| Universe | Meaning |
|---|---|
| **live** | In force in `17.9.13`. Implement and cite against these. |
| **leftover** | Still present on disk, peripheral or not on the core YouTube download path. |
| **ghost** | Named or referenced, not wired. Do not implement against these. |

## Citation rule (minified / obfuscated JS)

`../js/**/*.js` files are minified webpack bundles (1-line each) or obfuscated (`js/background.js`). Cite them by relative file path plus the exact symbol, message type, webpack module ID, or API call (e.g., `` `js/content/youtube.js` (`youtubeDownloader.decipher`) ``).

## Scope & out-of-scope files

Core runtime + YouTube download pipeline (`manifest.json`, `js/background.js`, `js/vendor/*`, `js/content/youtube.js`, `js/popup.js`, `js/options.js`).
Peripheral files not given dedicated cards: `extras/` (`float-video.js`, `video-search.js`), `js/content/rc.js`, `js/content/addoncrop.js`, `js/content/handle-links.js`, `js/diagnostics.js`, `js/iframe.js`, `css/`, `icons/`, `images/`, `_locales/`.

## Walk order

1. Start at [AGENTS.md](AGENTS.md) for terminology and routing.
2. Open [objects/CONTEXT.md](objects/CONTEXT.md) -> `<cluster>/_index.md` -> one card.
3. Never load all cards in `objects/` at once; read only the card(s) your change touches.
