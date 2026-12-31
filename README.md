# lemme-grab-hls

Unified Manifest V3 browser extension for **Chrome** and **Edge (v120+)** combining:
1. **Universal HLS / MP4 Downloader** — opt-in (`*.domain.com`) HLS segment prefetching, RAM caching, and automatic in-browser **MPEG-TS → MP4** remuxing (`fMP4`, `AES-128`, split audio, direct `.mp4`/`.webm`).
2. **Telegram WebK Downloader** (`web.telegram.org/k/`) — media viewer download button, restricted bubble context menu, and batch `D/L` selection card.
3. **YouTube Downloader by Addoncrop** — auto-installed on first run inside an embedded CrossPilot MV2 sandbox (`youtube.com`).

Zero npm runtime dependencies — no userscript manager required.

<details>
<summary><strong>Install</strong></summary>

**Chrome / Edge (v120+)**
1. Run `npm run build` (or extract the Chrome `.zip` from [Releases](https://github.com/poVvisal/lemme-grab-hls/releases/latest)).
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and click **Load unpacked** → select `dist/chrome/`.

</details>

<details>
<summary><strong>Build from Source</strong></summary>

Requires **Node.js 18+** (zero dependencies, no `npm install`).

```bash
npm run check   # syntax, manifest parity, and CONTEXT.md contract checks
npm run build   # unpacked dist/chrome/
npm run pack    # unpacked + .zip archive in dist/
npm run clean   # remove dist/
```

</details>

---

MIT — [LICENSE](LICENSE).
