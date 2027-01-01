# Mega Grab Bridge — Local Binaries (`bridge/bin/`)

## Prerequisites

1. **Build and load the extension first** (`npm run build`, then load `dist/chrome/` in Chrome/Edge or `dist/firefox/manifest.json` in Firefox).
2. **Copy the extension ID** from `chrome://extensions` or `edge://extensions` (Firefox uses the fixed ID `mega-grab@mega-grab.local`).
3. **Run the host installer** from the repo root:
   ```powershell
   node bridge/install-host.mjs --chrome-id=<YOUR_EXTENSION_ID> --browser=all
   ```

## Installing `N_m3u8DL-RE` (and optional `ffmpeg`)

Place platform binaries in this folder (all binaries here are gitignored) or put them on your system `PATH`:

- **Windows:** `bridge/bin/N_m3u8DL-RE.exe` (and optional `bridge/bin/ffmpeg.exe` for `-M format=mp4` muxing)
- **macOS / Linux:** `bridge/bin/N_m3u8DL-RE` (and optional `bridge/bin/ffmpeg`)

You can also point to an existing executable via the `N_M3U8DL_RE_PATH` environment variable. Resolution order:

1. `process.env.N_M3U8DL_RE_PATH`
2. `bridge/bin/N_m3u8DL-RE(.exe)`
3. System `PATH`

Verify setup inside Mega Grab **Popup → Settings → Local Bridge → Test Bridge**.
