# FlareClip

Automated Critical Ops highlight detector and clip studio. Loads a local
recording or a YouTube VOD, runs a fast OCR scan, and exports 9:16 / 16:9
clips.

## Desktop (Windows)

```powershell
npm install
npm run fetch:sidecars   # downloads ffmpeg + ffprobe + yt-dlp into src-tauri/binaries
npm run tauri:dev        # Vite + Tauri; the engine starts automatically (no extra terminal)
```

The sidecar binaries are **not committed** (ffmpeg alone is ~105 MB). The fetch
script downloads versions pinned in `scripts/sidecars.lock.json`, verifies the
SHA-256 against upstream, and installs them with Tauri's target-triple suffix:

```
src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe
src-tauri/binaries/ffprobe-x86_64-pc-windows-msvc.exe
src-tauri/binaries/yt-dlp-x86_64-pc-windows-msvc.exe
```

| Command | Effect |
| --- | --- |
| `npm run fetch:sidecars` | Downloads the pinned versions if missing (idempotent) |
| `npm run fetch:sidecars:latest` | Resolves the newest ffmpeg/yt-dlp and rewrites the lockfile |
| `node scripts/fetch-sidecars.mjs --force` | Re-downloads everything |
| `npm run tauri:build` | Fetches sidecars, then builds the installer |

If ffmpeg/ffprobe/yt-dlp are already on `PATH`, the app uses them as a
fallback — but pinned bundles keep results identical across machines. YouTube
resolution also gets stale over time, so run `fetch:sidecars:latest`
periodically.

## Manual install (fallback)

```powershell
winget install Gyan.FFmpeg
winget install yt-dlp.yt-dlp
```

Then start the app the usual way. The engine logs which binaries it resolved
(`[flareclip] ffmpeg sidecar=...`).

## Web only

```powershell
npm run dev    # Vite on http://localhost:3000
```

Local detection needs the engine on `http://127.0.0.1:8765`; run
`npm run tauri:dev` for the full desktop experience.
