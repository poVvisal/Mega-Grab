# YouTube Video Downloader System Map

Walkable graph of `youtube_video_downloader_17.9.13_crosspilot/`: what the nouns are, how YouTube extraction and downloads move, and what else moves if you touch one. The extension files in `../` remain the source of truth; this map only cites them.

## Where things live

| Folder / File | What it holds |
|---|---|
| [CONTEXT.md](CONTEXT.md) | How to walk this map, universes (`live` / `leftover` / `ghost`), citation rules, out-of-scope files |
| [_meta/schema.md](_meta/schema.md) | Closed node types and status rules |
| `_templates/` | Card templates (`object.md`, `process.md`) |
| `_tools/` | `index.py` (regenerate `_index.md`) and `links.py` (verify links) |
| [objects/CONTEXT.md](objects/CONTEXT.md) | Noun clusters (`runtime/`, `youtube/`, `downloads/`, `ui/`) |
| [processes/_index.md](processes/_index.md) | Verb cards (real cross-context flows) |
| [effects/CONTEXT.md](effects/CONTEXT.md) | Change-impact index ("if you change X, open these cards") |

## Route by question

| Question | Go to |
|---|---|
| What is noun X (manifest, background, Innertube, SABR, Flixmate, UI)? | [objects/CONTEXT.md](objects/CONTEXT.md) |
| How does YouTube extraction, deciphering, or downloading run? | [processes/_index.md](processes/_index.md) |
| What breaks if I change X? | [effects/CONTEXT.md](effects/CONTEXT.md) |

## Name collisions & terminology

| Term | Meaning in this codebase |
|---|---|
| **Background** | Two files: `js/vendor/background.js` (unobfuscated shared webpack chunk: fallback player-response, `youtubei.js` player/cipher, Flixmate WS client) vs. `js/background.js` (obfuscated main background router & download/task handler) |
| **Page runtime** | `js/vendor/page.js` — Vue 3 + `page.A.message` messaging client shared by `youtube.js`, `popup.js`, and `options.js` |
| **PoToken** | Proof-of-Origin token minted via `webPoMinter` / BotGuard challenge (`getChallengeFromApi`), required for Innertube player calls and SABR streaming |
