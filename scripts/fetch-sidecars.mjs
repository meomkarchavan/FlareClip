#!/usr/bin/env node
/**
 * Fetch the Tauri sidecar binaries (ffmpeg + ffprobe + yt-dlp) into
 * src-tauri/binaries with the target-triple suffix Tauri expects.
 *
 * The binaries are large (~115 MB ffmpeg, ~24 MB yt-dlp) and are gitignored.
 * Versions are pinned in scripts/sidecars.lock.json so every build uses the
 * same ffmpeg; yt-dlp can be refreshed with:
 *
 *   npm run fetch:sidecars:latest
 *
 * Flags:
 *   --force        re-download even if the files already exist
 *   --latest       ignore the lockfile and resolve the newest versions
 *   --update-lock  write the resolved versions/hashes to the lockfile
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_DIR = path.join(ROOT, 'src-tauri', 'binaries');
const LOCK_PATH = path.join(ROOT, 'scripts', 'sidecars.lock.json');
const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
const YTDLP_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
const YTDLP_DOWNLOAD = 'https://github.com/yt-dlp/yt-dlp/releases/download';
const UA = 'flareclip-sidecar-fetch/1.0 (+https://github.com/meomkarchavan/FlareClip)';

const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const LATEST = args.has('--latest');
const UPDATE_LOCK = args.has('--update-lock') || LATEST;

if (args.has('--help') || args.has('-h')) {
  console.log(await fs.readFile(fileURLToPath(import.meta.url), 'utf8'));
  process.exit(0);
}

if (process.platform !== 'win32') {
  console.warn('[sidecars] Automatic ffmpeg provisioning is implemented for Windows only.');
  console.warn('[sidecars] Install ffmpeg/ffprobe with your package manager (brew/apt) instead.');
}

function log(msg) {
  console.log(`[sidecars] ${msg}`);
}

function targetTriple() {
  const { platform, arch } = process;
  if (platform === 'win32' && arch === 'x64') return 'x86_64-pc-windows-msvc';
  if (platform === 'win32' && arch === 'arm64') return 'aarch64-pc-windows-msvc';
  if (platform === 'darwin' && arch === 'x64') return 'x86_64-apple-darwin';
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin';
  if (platform === 'linux' && arch === 'x64') return 'x86_64-unknown-linux-gnu';
  if (platform === 'linux' && arch === 'arm64') return 'aarch64-unknown-linux-gnu';
  throw new Error(`Unsupported platform/arch: ${platform}/${arch}`);
}

const TRIPLE = targetTriple();
const EXE = process.platform === 'win32' ? '.exe' : '';
const FFMPEG_OUT = path.join(BIN_DIR, `ffmpeg-${TRIPLE}${EXE}`);
const FFPROBE_OUT = path.join(BIN_DIR, `ffprobe-${TRIPLE}${EXE}`);
const YTDLP_OUT = path.join(BIN_DIR, `yt-dlp-${TRIPLE}${EXE}`);

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function getText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return (await res.text()).trim();
}

async function sha256File(file) {
  const hash = createHash('sha256');
  const handle = await fs.open(file, 'r');
  try {
    for await (const chunk of handle.createReadStream()) hash.update(chunk);
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

async function download(url, dest) {
  const started = Date.now();
  log(`downloading ${url}`);
  const res = await fetch(url, {
    headers: { 'user-agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(15 * 60_000),
  });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);

  const total = Number(res.headers.get('content-length') || 0);
  let received = 0;
  let nextReport = 0;

  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    received += chunk.length;
    if (total > 0) {
      const pct = Math.floor((received / total) * 100);
      if (pct >= nextReport) {
        nextReport = pct + 20;
        log(`  ${pct}% (${mb(received)} / ${mb(total)})`);
      }
    }
  });

  await pipeline(body, createWriteStream(dest));
  const secs = (Date.now() - started) / 1000;
  log(`  saved ${mb(received)} in ${secs.toFixed(1)}s`);
  return received;
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function verify(file, expected, label) {
  log(`verifying ${label} sha256`);
  const actual = await sha256File(file);
  if (actual !== expected) {
    throw new Error(
      `${label} checksum mismatch\n  expected ${expected}\n  actual   ${actual}\n` +
        'The upstream build changed. Re-run: npm run fetch:sidecars:latest'
    );
  }
}

async function readLock() {
  try {
    return JSON.parse(await fs.readFile(LOCK_PATH, 'utf8'));
  } catch {
    return {};
  }
}

async function writeLock(lock) {
  if (!UPDATE_LOCK) return;
  const ordered = {
    $comment: 'Pinned sidecar downloads. Refresh with: npm run fetch:sidecars:latest',
    ffmpeg: lock.ffmpeg || {},
    ytdlp: lock.ytdlp || {},
  };
  await fs.writeFile(LOCK_PATH, `${JSON.stringify(ordered, null, 2)}\n`);
  log(`updated lockfile ${path.relative(ROOT, LOCK_PATH)}`);
}

function extractZip(zip, dest) {
  if (process.platform === 'win32') {
    try {
      // bsdtar ships with Windows 10+ and is much faster than Expand-Archive.
      execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'pipe' });
      return;
    } catch {
      const q = (p) => `'${p.replace(/'/g, "''")}'`;
      execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${q(zip)} -DestinationPath ${q(dest)} -Force`],
        { stdio: 'pipe' }
      );
      return;
    }
  }
  execFileSync('unzip', ['-q', '-o', zip, '-d', dest], { stdio: 'pipe' });
}

async function findFile(dir, fileName) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = await findFile(full, fileName);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === fileName.toLowerCase()) {
      return full;
    }
  }
  return null;
}

async function installFrom(file, dest, label) {
  await fs.copyFile(file, dest);
  if (process.platform !== 'win32') await fs.chmod(dest, 0o755);
  const stat = await fs.stat(dest);
  log(`installed ${label} -> ${path.relative(ROOT, dest)} (${mb(stat.size)})`);
}

async function fetchFfmpeg(lock) {
  const needFfmpeg = !(await exists(FFMPEG_OUT)) || FORCE;
  const needFfprobe = !(await exists(FFPROBE_OUT)) || FORCE;
  if (!needFfmpeg && !needFfprobe) {
    log(`ffmpeg present (${mb((await fs.stat(FFMPEG_OUT)).size)}), ffprobe present`);
    return;
  }
  if (process.platform !== 'win32') {
    log('skipping ffmpeg download (non-Windows); put ffmpeg/ffprobe in src-tauri/binaries or on PATH');
    return;
  }

  const pinned = lock.ffmpeg?.[TRIPLE];
  let expected;
  let version;
  if (pinned && !LATEST) {
    expected = pinned.sha256;
    version = pinned.version;
    log(`using pinned ffmpeg ${version}`);
  } else {
    const [shaText, verText] = await Promise.all([
      getText(`${FFMPEG_URL}.sha256`),
      getText(`${FFMPEG_URL}.ver`).catch(() => 'unknown'),
    ]);
    expected = shaText.split(/\s+/)[0];
    version = verText.split(/\r?\n/)[0];
    log(`resolved upstream ffmpeg ${version}`);
  }

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flareclip-ffmpeg-'));
  try {
    const zip = path.join(tmp, 'ffmpeg.zip');
    await download(FFMPEG_URL, zip);
    await verify(zip, expected, 'ffmpeg');

    const unpacked = path.join(tmp, 'unpacked');
    await fs.mkdir(unpacked, { recursive: true });
    extractZip(zip, unpacked);

    if (needFfmpeg) {
      const src = await findFile(unpacked, `ffmpeg${EXE}`);
      if (!src) throw new Error('ffmpeg.exe not found in the downloaded archive');
      await installFrom(src, FFMPEG_OUT, 'ffmpeg');
    }
    if (needFfprobe) {
      const src = await findFile(unpacked, `ffprobe${EXE}`);
      if (!src) throw new Error('ffprobe.exe not found in the downloaded archive');
      await installFrom(src, FFPROBE_OUT, 'ffprobe');
    }

    lock.ffmpeg = lock.ffmpeg || {};
    lock.ffmpeg[TRIPLE] = { version, url: FFMPEG_URL, sha256: expected };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

function ytdlpAssetName() {
  if (process.platform === 'win32') return 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  return 'yt-dlp_linux';
}

async function fetchYtdlp(lock) {
  if ((await exists(YTDLP_OUT)) && !FORCE) {
    log(`yt-dlp present (${mb((await fs.stat(YTDLP_OUT)).size)})`);
    return;
  }

  const pinned = lock.ytdlp?.[TRIPLE];
  let tag;
  if (pinned && !LATEST) {
    tag = pinned.tag;
    log(`using pinned yt-dlp ${tag}`);
  } else {
    const res = await fetch(YTDLP_API, {
      headers: { 'user-agent': UA, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`GitHub API failed: ${res.status} ${res.statusText}`);
    tag = (await res.json()).tag_name;
    log(`resolved upstream yt-dlp ${tag}`);
  }

  const asset = ytdlpAssetName();
  const base = `${YTDLP_DOWNLOAD}/${tag}`;
  const sums = await getText(`${base}/SHA2-256SUMS`);
  const line = sums.split(/\r?\n/).find((l) => l.trim().split(/\s+/).pop() === asset);
  if (!line) throw new Error(`No ${asset} checksum in SHA2-256SUMS for ${tag}`);
  const expected = line.trim().split(/\s+/)[0];

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flareclip-ytdlp-'));
  try {
    const file = path.join(tmp, asset);
    await download(`${base}/${asset}`, file);
    await verify(file, expected, 'yt-dlp');
    await installFrom(file, YTDLP_OUT, 'yt-dlp');

    lock.ytdlp = lock.ytdlp || {};
    lock.ytdlp[TRIPLE] = { tag, asset, sha256: expected };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

async function main() {
  log(`target ${TRIPLE}`);
  await fs.mkdir(BIN_DIR, { recursive: true });

  const lock = await readLock();
  await fetchFfmpeg(lock);
  await fetchYtdlp(lock);
  await writeLock(lock);

  log('done. binaries ready in src-tauri/binaries');
}

main().catch((err) => {
  console.error(`[sidecars] error: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
