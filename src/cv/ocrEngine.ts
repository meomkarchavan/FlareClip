import { createWorker, PSM, Worker } from 'tesseract.js';
import {
  AlivePlayerHudGuardResult,
  BannerFrameResult,
  EventCategory,
  MedalLabelFrameResult,
  MedalLabelTag,
  NormalizedRect,
  OcrFrameResult,
  OcrLineMatch,
} from './types';

let workerPromise: Promise<Worker> | null = null;
let workerMode: 'killfeed' | 'singleline' | null = null;

let gateCanvas: HTMLCanvasElement | null = null;
let gateCtx: CanvasRenderingContext2D | null = null;
let bannerGateCanvas: HTMLCanvasElement | null = null;
let bannerGateCtx: CanvasRenderingContext2D | null = null;
let medalGateCanvas: HTMLCanvasElement | null = null;
let medalGateCtx: CanvasRenderingContext2D | null = null;
let aliveHudCanvas: HTMLCanvasElement | null = null;
let aliveHudCtx: CanvasRenderingContext2D | null = null;

// Critical Ops top-right HP/Armor/Ammo HUD region — present ONLY when local player is ALIVE
export const TOP_RIGHT_ALIVE_HUD_ROI: NormalizedRect = {
  x: 0.78,
  y: 0.01,
  w: 0.21,
  h: 0.085,
};

export const BANNER_KEYWORDS = [
  'THE BREACH WIN',
  'BREACH WIN',
  'COALITION WIN',
  'VICTORY',
  'MATCH WON',
] as const;

export const IGNORED_BANNER_PHRASES = [
  'THE BOMB HAS BEEN PLANTED',
  'BOMB HAS BEEN PLANTED',
  'YOU HAVE PICKED UP THE BOMB',
  'TEAMS HAVE BEEN FLIPPED',
  'TIMEOUT',
  'DESTROY ONE OF',
  'DEFEND THE BOMB',
] as const;

export function bannerKeywordToDisplayTag(kw: string): string {
  const up = kw.toUpperCase();
  if (up.includes('COALITION')) return 'Coalition Win';
  if (up.includes('BREACH')) return 'Breach Win';
  if (up.includes('VICTORY') || up.includes('MATCH WON')) return 'Victory';
  return 'Round Win';
}

interface MedalLabelSpec {
  phrase: string;
  tag: MedalLabelTag;
  category: EventCategory;
  displayTag: string;
  streakCount?: number;
  specific: boolean;
}

export const MEDAL_LABEL_SPECS: readonly MedalLabelSpec[] = [
  { phrase: 'QUADRUPLE KILL', tag: 'quadruple', category: 'multi_kill', displayTag: '4K Quad', streakCount: 4, specific: true },
  { phrase: 'TRIPLE KILL', tag: 'triple', category: 'multi_kill', displayTag: '3K Triple', streakCount: 3, specific: true },
  { phrase: 'DOUBLE KILL', tag: 'double', category: 'multi_kill', displayTag: '2K Double', streakCount: 2, specific: true },
  { phrase: 'KNIFE KILL', tag: 'knife', category: 'knife', displayTag: 'Knife', specific: true },
  { phrase: 'WALL BANG', tag: 'wallbang', category: 'wallbang', displayTag: 'Wallbang', specific: true },
  { phrase: 'WALLBANG', tag: 'wallbang', category: 'wallbang', displayTag: 'Wallbang', specific: true },
  { phrase: 'NO SCOPE', tag: 'noscope', category: 'noscope', displayTag: 'No-Scope', specific: true },
  { phrase: 'NOSCOPE', tag: 'noscope', category: 'noscope', displayTag: 'No-Scope', specific: true },
  { phrase: 'HEADSHOT', tag: 'headshot', category: 'headshot', displayTag: 'Headshot', specific: true },
  { phrase: 'KNIFE', tag: 'knife', category: 'knife', displayTag: 'Knife', specific: true },
  { phrase: 'ACE', tag: 'ace', category: 'ace', displayTag: '5K Ace', streakCount: 5, specific: true },
  { phrase: 'KILL', tag: 'kill', category: 'kill', displayTag: 'Kill', specific: false },
];

export interface KillFeedGateResult {
  hasText: boolean;
  changed: boolean;
  shouldRunOcr: boolean;
  textRatio: number;
  changeRatio: number;
  signature: Uint8Array;
}

export interface MedalLabelGateResult {
  hasWhiteText: boolean;
  changed: boolean;
  shouldRunOcr: boolean;
  whiteRatio: number;
  transitions: number;
  changeRatio: number;
  signature: Uint8Array;
}

export interface BannerGateResult {
  hasBannerContrast: boolean;
  changed: boolean;
  shouldRunOcr: boolean;
  whiteRatio: number;
  transitions: number;
  changeRatio: number;
  signature: Uint8Array;
}

function getSourceDimensions(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement
): { srcW: number; srcH: number } {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight
      : source.height;
  return { srcW, srcH };
}

/**
 * 0.05ms Alive-Player / Spectator Guard for Critical Ops Renewed.
 * Samples the top-right HP/Armor/Ammo HUD box ({ x: 0.78, y: 0.01, w: 0.21, h: 0.085 }):
 * - When local player is ALIVE, bright white HUD digits (lum > 180) are always present (ratio >= 0.015).
 * - When DEAD/SPECTATING, or in Buy Menu / Scoreboard / Intro, the top-right HUD disappears (ratio < 0.015).
 */
export function inspectAlivePlayerHudGuard(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect = TOP_RIGHT_ALIVE_HUD_ROI
): AlivePlayerHudGuardResult {
  const gw = 64;
  const gh = 18;
  if (!aliveHudCanvas) {
    aliveHudCanvas = document.createElement('canvas');
    aliveHudCanvas.width = gw;
    aliveHudCanvas.height = gh;
    aliveHudCtx = aliveHudCanvas.getContext('2d', { willReadFrequently: true });
  }

  const { srcW, srcH } = getSourceDimensions(source);
  if (!aliveHudCtx || !srcW || !srcH) {
    return { isAlive: true, brightRatio: 0.05 };
  }

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(12, Math.floor(roi.w * srcW));
  const sh = Math.max(8, Math.floor(roi.h * srcH));

  aliveHudCtx.drawImage(source, sx, sy, sw, sh, 0, 0, gw, gh);
  const { data } = aliveHudCtx.getImageData(0, 0, gw, gh);
  const count = gw * gh;

  let brightPixels = 0;
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    if (lum > 180) brightPixels++;
  }

  const brightRatio = brightPixels / count;
  return {
    isAlive: brightRatio >= 0.015,
    brightRatio,
  };
}

/**
 * Ultra-fast (~0.15ms) Kill-Feed pre-filter for 3-4+ hour streams.
 */
export function inspectKillFeedActivity(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  prevSignature: Uint8Array | null
): KillFeedGateResult {
  const gw = 64;
  const gh = 32;
  if (!gateCanvas) {
    gateCanvas = document.createElement('canvas');
    gateCanvas.width = gw;
    gateCanvas.height = gh;
    gateCtx = gateCanvas.getContext('2d', { willReadFrequently: true });
  }

  const signature = new Uint8Array(gw * gh);
  if (!gateCtx) {
    return {
      hasText: true,
      changed: true,
      shouldRunOcr: true,
      textRatio: 0.1,
      changeRatio: 1,
      signature,
    };
  }

  const { srcW, srcH } = getSourceDimensions(source);
  if (!srcW || !srcH) {
    return {
      hasText: false,
      changed: false,
      shouldRunOcr: false,
      textRatio: 0,
      changeRatio: 0,
      signature,
    };
  }

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(12, Math.floor(roi.w * srcW));
  const sh = Math.max(12, Math.floor(roi.h * srcH));

  gateCtx.drawImage(source, sx, sy, sw, sh, 0, 0, gw, gh);
  const { data } = gateCtx.getImageData(0, 0, gw, gh);

  const count = gw * gh;
  const lums = new Uint8Array(count);
  let lumSum = 0;
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const maxC = Math.max(data[idx], data[idx + 1], data[idx + 2]);
    const lum = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    const boosted = Math.min(255, Math.round(lum * 0.65 + maxC * 0.35));
    lums[i] = boosted;
    lumSum += boosted;
  }

  const avgLum = lumSum / count;
  const cutoff = Math.max(132, Math.min(194, avgLum + 40));

  let textPixels = 0;
  let horizontalTransitions = 0;
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    let prevBit = 0;
    for (let x = 0; x < gw; x++) {
      const bit = lums[row + x] >= cutoff ? 1 : 0;
      signature[row + x] = bit;
      if (bit) textPixels++;
      if (x > 0 && bit !== prevBit) horizontalTransitions++;
      prevBit = bit;
    }
  }

  const textRatio = textPixels / count;
  const hasText = textRatio >= 0.01 && textRatio <= 0.44 && horizontalTransitions >= 30;

  let diffBits = 0;
  if (prevSignature && prevSignature.length === signature.length) {
    for (let i = 0; i < count; i++) {
      if (signature[i] !== prevSignature[i]) diffBits++;
    }
  } else {
    diffBits = count;
  }

  const changeRatio = diffBits / count;
  const changed = !prevSignature || changeRatio >= 0.018;

  return {
    hasText,
    changed,
    shouldRunOcr: hasText && changed,
    textRatio,
    changeRatio,
    signature,
  };
}

/**
 * <0.1ms Pass 1 pre-OCR gate for Critical Ops medalLabelRoi (480p-safe lum > 180):
 * - Bright white pixels (lum > 180) between 1.0% and 40% of the box
 * - Horizontal ink transitions >= 14
 * - Frame-to-frame binary diff > 2.0% so the same medal isn't re-OCR'd twice
 */
export function inspectMedalLabelActivity(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  prevSignature: Uint8Array | null = null
): MedalLabelGateResult {
  const gw = 64;
  const gh = 22;
  if (!medalGateCanvas) {
    medalGateCanvas = document.createElement('canvas');
    medalGateCanvas.width = gw;
    medalGateCanvas.height = gh;
    medalGateCtx = medalGateCanvas.getContext('2d', { willReadFrequently: true });
  }

  const signature = new Uint8Array(gw * gh);
  const { srcW, srcH } = getSourceDimensions(source);
  if (!medalGateCtx || !srcW || !srcH) {
    return {
      hasWhiteText: false,
      changed: false,
      shouldRunOcr: false,
      whiteRatio: 0,
      transitions: 0,
      changeRatio: 0,
      signature,
    };
  }

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(10, Math.floor(roi.w * srcW));
  const sh = Math.max(8, Math.floor(roi.h * srcH));

  medalGateCtx.drawImage(source, sx, sy, sw, sh, 0, 0, gw, gh);
  const { data } = medalGateCtx.getImageData(0, 0, gw, gh);
  const count = gw * gh;

  let whitePixels = 0;
  let transitions = 0;
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    let prevBit = 0;
    for (let x = 0; x < gw; x++) {
      const i = row + x;
      const idx = i * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const bit = lum > 180 ? 1 : 0;
      signature[i] = bit;
      if (bit) whitePixels++;
      if (x > 0 && bit !== prevBit) transitions++;
      prevBit = bit;
    }
  }

  const whiteRatio = whitePixels / count;
  const hasWhiteText = whiteRatio >= 0.01 && whiteRatio <= 0.4 && transitions >= 14;

  let diffBits = 0;
  if (prevSignature && prevSignature.length === signature.length) {
    for (let i = 0; i < count; i++) {
      if (signature[i] !== prevSignature[i]) diffBits++;
    }
  } else {
    diffBits = count;
  }

  const changeRatio = diffBits / count;
  const changed = !prevSignature || changeRatio > 0.02;

  return {
    hasWhiteText,
    changed,
    shouldRunOcr: hasWhiteText && changed,
    whiteRatio,
    transitions,
    changeRatio,
    signature,
  };
}

/**
 * Relaxed Critical Ops Round-End Banner Gate on roundBannerRoi:
 * Works even when bright map geometry or medals sit behind the translucent bar:
 * - Bright white pixels (lum > 205) between 1.2% and 30%
 * - Horizontal ink transitions >= 16
 * - Frame-to-frame binary diff > 2.0%
 */
export function inspectBannerActivity(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  prevSignature: Uint8Array | null = null
): BannerGateResult {
  const gw = 80;
  const gh = 24;
  if (!bannerGateCanvas) {
    bannerGateCanvas = document.createElement('canvas');
    bannerGateCanvas.width = gw;
    bannerGateCanvas.height = gh;
    bannerGateCtx = bannerGateCanvas.getContext('2d', { willReadFrequently: true });
  }

  const signature = new Uint8Array(gw * gh);
  const { srcW, srcH } = getSourceDimensions(source);
  if (!bannerGateCtx || !srcW || !srcH) {
    return {
      hasBannerContrast: false,
      changed: false,
      shouldRunOcr: false,
      whiteRatio: 0,
      transitions: 0,
      changeRatio: 0,
      signature,
    };
  }

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(16, Math.floor(roi.w * srcW));
  const sh = Math.max(10, Math.floor(roi.h * srcH));

  bannerGateCtx.drawImage(source, sx, sy, sw, sh, 0, 0, gw, gh);
  const { data } = bannerGateCtx.getImageData(0, 0, gw, gh);

  const count = gw * gh;
  let whitePixels = 0;
  let transitions = 0;

  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    let prevBit = 0;
    for (let x = 0; x < gw; x++) {
      const i = row + x;
      const idx = i * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const bit = lum > 180 ? 1 : 0;
      signature[i] = bit;
      if (bit) whitePixels++;
      if (x > 0 && bit !== prevBit) transitions++;
      prevBit = bit;
    }
  }

  const whiteRatio = whitePixels / count;
  const hasBannerContrast = whiteRatio >= 0.01 && whiteRatio <= 0.4 && transitions >= 14;

  let diffBits = 0;
  if (prevSignature && prevSignature.length === signature.length) {
    for (let i = 0; i < count; i++) {
      if (signature[i] !== prevSignature[i]) diffBits++;
    }
  } else {
    diffBits = count;
  }

  const changeRatio = diffBits / count;
  const changed = !prevSignature || changeRatio > 0.02;

  return {
    hasBannerContrast,
    changed,
    shouldRunOcr: hasBannerContrast && changed,
    whiteRatio,
    transitions,
    changeRatio,
    signature,
  };
}

/**
 * Lazily initializes a single reusable local Tesseract.js WebAssembly OCR worker
 * and switches cleanly between multi-line kill-feed mode and PSM 7 single-line
 * uppercase mode ("ABCDEFGHIJKLMNOPQRSTUVWXYZ ") for Medal Labels & Round Banners.
 */
export async function getOcrWorker(mode: 'killfeed' | 'singleline' = 'killfeed'): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker('eng');
  }
  const worker = await workerPromise;
  if (workerMode !== mode) {
    if (mode === 'singleline') {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ ',
      });
    } else {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        tessedit_char_whitelist:
          'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-.[]()|/: ',
      });
    }
    workerMode = mode;
  }
  return worker;
}

/**
 * 480p-safe Kill-Feed preprocessing:
 * Upscales crop until height >= 180px (capped at 4x), boosts team colors & inverts to black-on-white.
 */
export function preprocessKillFeedCanvas(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  targetHeight = 180
): HTMLCanvasElement {
  const { srcW, srcH } = getSourceDimensions(source);

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(16, Math.floor(roi.w * srcW));
  const sh = Math.max(12, Math.floor(roi.h * srcH));

  const rawScale = Math.max(1, Math.min(4, targetHeight / sh));
  const outW = Math.max(64, Math.min(1600, Math.round(sw * rawScale)));
  const outH = Math.max(48, Math.round(sh * (outW / sw)));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);

  const img = ctx.getImageData(0, 0, outW, outH);
  const d = img.data;

  let lumSum = 0;
  const count = outW * outH;
  const lums = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const maxC = Math.max(d[idx], d[idx + 1], d[idx + 2]);
    const lum = Math.round(0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]);
    const boosted = Math.min(255, Math.round(lum * 0.65 + maxC * 0.35));
    lums[i] = boosted;
    lumSum += boosted;
  }

  const avgLum = lumSum / Math.max(1, count);
  const cutoff = Math.max(122, Math.min(182, avgLum + 34));

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const isText = lums[i] >= cutoff;
    const val = isText ? 12 : 250;
    d[idx] = val;
    d[idx + 1] = val;
    d[idx + 2] = val;
    d[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * 480p-safe adaptive white-text preprocessing for medalLabelRoi & roundBannerRoi:
 * - Upscales until crop height >= 96px (capped at 5x) so 480p and 1080p feed Tesseract crisp text.
 * - Binarizes bright text (lum > 175 -> black on white) with a 14px white padding border for PSM 7.
 */
export function preprocessWhiteTextCanvas(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  targetHeight = 96
): HTMLCanvasElement {
  const { srcW, srcH } = getSourceDimensions(source);
  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(12, Math.floor(roi.w * srcW));
  const sh = Math.max(8, Math.floor(roi.h * srcH));

  const rawScale = Math.max(1, Math.min(5, targetHeight / sh));
  const innerW = Math.max(48, Math.min(1600, Math.round(sw * rawScale)));
  const innerH = Math.max(24, Math.round(sh * (innerW / sw)));
  const pad = 14;

  const canvas = document.createElement('canvas');
  canvas.width = innerW + pad * 2;
  canvas.height = innerH + pad * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, pad, pad, innerW, innerH);

  const img = ctx.getImageData(pad, pad, innerW, innerH);
  const d = img.data;
  const count = innerW * innerH;

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
    const val = lum > 175 ? 0 : 255;
    d[idx] = val;
    d[idx + 1] = val;
    d[idx + 2] = val;
    d[idx + 3] = 255;
  }

  ctx.putImageData(img, pad, pad);
  return canvas;
}

function normalizeOcrToken(str: string): string {
  return str
    .toLowerCase()
    .replace(/[0]/g, 'o')
    .replace(/[1|!]/g, 'l')
    .replace(/[5]/g, 's')
    .replace(/[^a-z0-9]/g, '');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function findBestAliasInLine(
  rawLine: string,
  alias: string
): { similarity: number; posRatio: number } {
  const normAlias = normalizeOcrToken(alias);
  if (normAlias.length < 2) return { similarity: 0, posRatio: 0.5 };

  const normChars: string[] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < rawLine.length; i++) {
    const n = normalizeOcrToken(rawLine[i]);
    if (n) {
      normChars.push(n);
      origIndices.push(i);
    }
  }
  const normLine = normChars.join('');
  if (normLine.length < 2) return { similarity: 0, posRatio: 0.5 };

  const targetLen = normAlias.length;
  let bestSim = 0;
  let bestCenterRatio = 0.5;

  const minWin = Math.max(2, targetLen - 1);
  const maxWin = Math.min(normLine.length, targetLen + 1);

  for (let win = minWin; win <= maxWin; win++) {
    for (let start = 0; start <= normLine.length - win; start++) {
      const sub = normLine.slice(start, start + win);
      const dist = levenshtein(sub, normAlias);
      const sim = 1 - dist / Math.max(sub.length, targetLen);
      if (sim > bestSim) {
        bestSim = sim;
        const origStart = origIndices[start] ?? 0;
        const origEnd =
          origIndices[Math.min(origIndices.length - 1, start + win - 1)] ?? rawLine.length;
        const center = (origStart + origEnd) / 2;
        bestCenterRatio = center / Math.max(1, rawLine.length);
      }
    }
  }

  return { similarity: bestSim, posRatio: bestCenterRatio };
}

export function computeTokenSimilarity(a: string, b: string): number {
  const na = normalizeOcrToken(a);
  const nb = normalizeOcrToken(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  const dist = levenshtein(na, nb);
  return 1 - dist / Math.max(na.length, nb.length);
}

const WEAPON_NOISE_TOKENS = new Set([
  'hs',
  'head',
  'headshot',
  'ak',
  'ak47',
  'm4',
  'awp',
  'uratio',
  'deagle',
  'p250',
  'xd45',
  'hk417',
  'sa58',
  'sg551',
  'aug',
  'mp5',
  'mp7',
  'p90',
  'vector',
  'super90',
  'fp6',
  'trg22',
  'm14',
  'mr96',
  'gsr',
  'dual',
  'knife',
  'balisong',
  'karambit',
  'remix',
  'kukri',
  'he',
  'frag',
  'flash',
  'smoke',
]);

/**
 * Extracts the victim name from the right side of a Critical Ops kill-feed row
 * (e.g. "LocalPlayer [AK47] EnemyName" -> "EnemyName").
 */
export function extractKillFeedVictimName(rawLine: string, killerAlias: string): string {
  const tokens = rawLine
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-zA-Z0-9_.-]+|[^a-zA-Z0-9_.-]+$/g, ''))
    .filter((t) => normalizeOcrToken(t).length >= 2);

  if (tokens.length === 0) return '';

  let startIdx = 0;
  if (killerAlias.trim().length >= 2) {
    while (
      startIdx < tokens.length - 1 &&
      computeTokenSimilarity(tokens[startIdx], killerAlias) >= 0.6
    ) {
      startIdx++;
    }
  }

  const remaining = tokens.slice(startIdx);
  if (remaining.length === 0) return '';

  const nonWeapon = remaining.filter((t) => !WEAPON_NOISE_TOKENS.has(normalizeOcrToken(t)));
  if (nonWeapon.length > 0) {
    return nonWeapon[nonWeapon.length - 1];
  }
  return remaining[remaining.length - 1];
}

export interface KillFeedCooldownState {
  lastKillTimestampSec: number;
  lastVictimName: string;
  recentKills: Array<{ timestampSec: number; victimName: string }>;
  lastDeathTimestampSec: number;
}

export function createKillFeedCooldownState(): KillFeedCooldownState {
  return {
    lastKillTimestampSec: -999,
    lastVictimName: '',
    recentKills: [],
    lastDeathTimestampSec: -999,
  };
}

/**
 * Victim-aware Kill-Feed cooldown guard against OCR typos double-firing the same row:
 * - Tracks the last kill timestamp and victim name.
 * - Within 3.8s of the previous kill-feed hit, only emits a second kill if the new victim name
 *   has Levenshtein similarity < 0.55 to the previous victim name (and active lingering rows within 4.8s).
 * - Deaths enforce a 4.0s cooldown.
 */
export function shouldEmitKillFeedLine(
  state: KillFeedCooldownState,
  timestampSec: number,
  category: EventCategory,
  victimName: string
): boolean {
  if (category === 'death') {
    if (timestampSec - state.lastDeathTimestampSec < 4.0) return false;
    state.lastDeathTimestampSec = timestampSec;
    return true;
  }

  state.recentKills = state.recentKills.filter((k) => timestampSec - k.timestampSec < 4.8);

  const normVictim = normalizeOcrToken(victimName);

  if (timestampSec - state.lastKillTimestampSec < 3.8) {
    if (normVictim.length < 2) {
      return false;
    }
    if (computeTokenSimilarity(victimName, state.lastVictimName) >= 0.55) {
      return false;
    }
  }

  // Also suppress re-reading an earlier row that is still lingering on screen (< 4.8s)
  if (normVictim.length >= 2) {
    for (const prev of state.recentKills) {
      if (computeTokenSimilarity(victimName, prev.victimName) >= 0.55) {
        return false;
      }
    }
  }

  state.lastKillTimestampSec = timestampSec;
  state.lastVictimName = victimName;
  state.recentKills.push({ timestampSec, victimName });
  return true;
}

/**
 * Pass 1: Runs local Tesseract.js OCR on the Kill-Feed ROI and checks whether any of the
 * user's in-game aliases appear on the left side (Killer -> Kill/Headshot)
 * or right side (Victim -> Death).
 */
export async function runKillFeedOcrOnFrame(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  playerNameInput: string,
  minSimilarity = 0.72,
  detectDeaths = true
): Promise<OcrFrameResult> {
  const t0 = performance.now();
  const processed = preprocessKillFeedCanvas(source, roi, 180);
  const previewDataUrl = processed.toDataURL('image/png');

  const aliases = playerNameInput
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const worker = await getOcrWorker('killfeed');
  const { data } = await worker.recognize(processed);
  const rawText = (data.text || '').trim();
  const rawLines = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const lineMatches: OcrLineMatch[] = rawLines.map((line) => {
    let bestAlias = '';
    let bestSim = 0;
    let bestPos = 0.5;

    for (const alias of aliases) {
      const res = findBestAliasInLine(line, alias);
      if (res.similarity > bestSim) {
        bestSim = res.similarity;
        bestAlias = alias;
        bestPos = res.posRatio;
      }
    }

    if (bestSim < minSimilarity) {
      return {
        rawText: line,
        side: 'none',
        matchedAlias: '',
        similarity: bestSim,
        category: null,
      };
    }

    const side: 'left' | 'right' = bestPos <= 0.52 ? 'left' : 'right';
    let category: EventCategory | null = null;
    let victimName: string | undefined;
    if (side === 'left') {
      const hasHsToken = /\b(hs|head|headshot)\b/i.test(line);
      category = hasHsToken ? 'headshot' : 'kill';
      victimName = extractKillFeedVictimName(line, bestAlias);
    } else if (detectDeaths) {
      category = 'death';
      victimName = bestAlias;
    }

    return {
      rawText: line,
      side,
      matchedAlias: bestAlias,
      victimName,
      similarity: bestSim,
      category,
    };
  });

  return {
    rawText,
    lines: lineMatches,
    previewDataUrl,
    durationMs: Math.round(performance.now() - t0),
  };
}

/**
 * Pass 1 Independent Critical Ops Medal-Label OCR on medalLabelRoi.
 * - Enforces 0.05ms Alive-Player / Spectator Guard (top-right HUD brightRatio >= 0.015) unless skipped.
 * - Uses 480p-safe adaptive target-height upscaling (>= 96px, capped at 5x) + lum > 175 binarize + 14px border + PSM 7.
 * - Fuzzy-matches (>= 0.72) HEADSHOT, WALL BANG/WALLBANG, NO SCOPE, KNIFE, DOUBLE/TRIPLE/QUADRUPLE KILL, ACE, KILL (len 3..5).
 * - Explicitly IGNORES "ASSIST".
 */
export async function runMedalLabelOcrOnFrame(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  minSimilarity = 0.72,
  bypassGate = false,
  precomputedGate?: MedalLabelGateResult,
  enforceSpectatorGuard = true,
  precomputedAliveGuard?: AlivePlayerHudGuardResult,
  topRightHpRoi: NormalizedRect = TOP_RIGHT_ALIVE_HUD_ROI
): Promise<MedalLabelFrameResult> {
  const t0 = performance.now();

  const aliveGuard = precomputedAliveGuard ?? inspectAlivePlayerHudGuard(source, topRightHpRoi);
  if (enforceSpectatorGuard && !aliveGuard.isAlive) {
    return {
      rawText: '',
      matchedLabel: null,
      category: null,
      tag: null,
      displayTag: null,
      similarity: 0,
      whiteRatio: 0,
      transitions: 0,
      changeRatio: 0,
      gatePassed: false,
      skippedBySpectatorGuard: true,
      topRightHudBrightRatio: aliveGuard.brightRatio,
      previewDataUrl: '',
      durationMs: Math.round(performance.now() - t0),
    };
  }

  const gate = precomputedGate ?? inspectMedalLabelActivity(source, roi, null);

  if (!bypassGate && !gate.hasWhiteText) {
    return {
      rawText: '',
      matchedLabel: null,
      category: null,
      tag: null,
      displayTag: null,
      similarity: 0,
      whiteRatio: gate.whiteRatio,
      transitions: gate.transitions,
      changeRatio: gate.changeRatio,
      gatePassed: false,
      skippedBySpectatorGuard: false,
      topRightHudBrightRatio: aliveGuard.brightRatio,
      previewDataUrl: '',
      durationMs: Math.round(performance.now() - t0),
    };
  }

  const processed = preprocessWhiteTextCanvas(source, roi, 96);
  const previewDataUrl = processed.toDataURL('image/png');

  const worker = await getOcrWorker('singleline');
  const { data } = await worker.recognize(processed);
  const rawText = (data.text || '').trim().toUpperCase().replace(/\s+/g, ' ');

  if (!rawText || rawText.length < 3) {
    return {
      rawText,
      matchedLabel: null,
      category: null,
      tag: null,
      displayTag: null,
      similarity: 0,
      whiteRatio: gate.whiteRatio,
      transitions: gate.transitions,
      changeRatio: gate.changeRatio,
      gatePassed: gate.hasWhiteText,
      skippedBySpectatorGuard: false,
      topRightHudBrightRatio: aliveGuard.brightRatio,
      previewDataUrl,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  // Explicitly IGNORE "ASSIST" medals so they never emit kill/highlight events
  if (/\bASSIST\b/.test(rawText) || findBestAliasInLine(rawText, 'ASSIST').similarity >= 0.78) {
    return {
      rawText,
      matchedLabel: null,
      category: null,
      tag: null,
      displayTag: null,
      similarity: 0,
      whiteRatio: gate.whiteRatio,
      transitions: gate.transitions,
      changeRatio: gate.changeRatio,
      gatePassed: gate.hasWhiteText,
      skippedBySpectatorGuard: false,
      topRightHudBrightRatio: aliveGuard.brightRatio,
      previewDataUrl,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  // First check specific labels (HEADSHOT, WALL BANG, NO SCOPE, KNIFE, DOUBLE/TRIPLE/QUADRUPLE KILL, ACE)
  let bestSpec: MedalLabelSpec | null = null;
  let bestSim = 0;

  for (const spec of MEDAL_LABEL_SPECS) {
    if (!spec.specific) continue;
    if (spec.phrase === 'ACE') {
      const compactAlpha = rawText.replace(/[^A-Z]/g, '');
      if (/\bACE\b/.test(rawText) || (compactAlpha.length <= 4 && levenshtein(compactAlpha, 'ACE') <= 0)) {
        if (bestSim < 0.96) {
          bestSim = 0.98;
          bestSpec = spec;
        }
      }
      continue;
    }
    const res = findBestAliasInLine(rawText, spec.phrase);
    if (res.similarity >= minSimilarity && res.similarity > bestSim) {
      bestSim = res.similarity;
      bestSpec = spec;
    }
  }

  // Fallback to standard "KILL" only if trimmed alpha string is 3..5 chars and exact/near match
  if (!bestSpec) {
    const compactAlpha = rawText.replace(/[^A-Z]/g, '');
    if (compactAlpha.length >= 3 && compactAlpha.length <= 5) {
      const dist = levenshtein(compactAlpha, 'KILL');
      const sim = 1 - dist / Math.max(compactAlpha.length, 4);
      if (sim >= minSimilarity) {
        bestSpec = MEDAL_LABEL_SPECS[MEDAL_LABEL_SPECS.length - 1];
        bestSim = sim;
      }
    }
  }

  return {
    rawText,
    matchedLabel: bestSpec ? bestSpec.phrase : null,
    category: bestSpec ? bestSpec.category : null,
    tag: bestSpec ? bestSpec.tag : null,
    displayTag: bestSpec ? bestSpec.displayTag : null,
    streakCount: bestSpec?.streakCount,
    similarity: bestSim,
    whiteRatio: gate.whiteRatio,
    transitions: gate.transitions,
    changeRatio: gate.changeRatio,
    gatePassed: gate.hasWhiteText,
    skippedBySpectatorGuard: false,
    topRightHudBrightRatio: aliveGuard.brightRatio,
    previewDataUrl,
    durationMs: Math.round(performance.now() - t0),
  };
}

function isIgnoredCenterBanner(rawText: string): boolean {
  if (
    /\b(BOMB|PLANTED|PICKED UP|FLIPPED|TIMEOUT|DESTROY ONE|DEFEND THE)\b/.test(rawText)
  ) {
    return true;
  }
  for (const phrase of IGNORED_BANNER_PHRASES) {
    if (findBestAliasInLine(rawText, phrase).similarity >= 0.72) {
      return true;
    }
  }
  return false;
}

/**
 * Critical Ops Round-End Banner OCR on roundBannerRoi.
 * - 480p-safe adaptive target-height upscaling (>= 96px, capped at 5x) + lum > 175 binarize + 14px border + PSM 7.
 * - Explicitly ignores non-win center banners (bomb planted, picked up bomb, teams flipped, timeout, etc.).
 * - Matches ONLY true win banners (>= 0.74): THE BREACH WIN / BREACH WIN, COALITION WIN, VICTORY / MATCH WON.
 */
export async function runBannerOcrOnFrame(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  roi: NormalizedRect,
  minSimilarity = 0.74,
  precomputedGate?: BannerGateResult
): Promise<BannerFrameResult> {
  const t0 = performance.now();
  const gate = precomputedGate ?? inspectBannerActivity(source, roi, null);
  const processed = preprocessWhiteTextCanvas(source, roi, 96);
  const previewDataUrl = processed.toDataURL('image/png');

  const worker = await getOcrWorker('singleline');
  const { data } = await worker.recognize(processed);
  const rawText = (data.text || '').trim().toUpperCase().replace(/\s+/g, ' ');

  let bestKeyword: (typeof BANNER_KEYWORDS)[number] | null = null;
  let bestSim = 0;

  if (rawText.length >= 5 && !isIgnoredCenterBanner(rawText)) {
    for (const kw of BANNER_KEYWORDS) {
      const res = findBestAliasInLine(rawText, kw);
      if (res.similarity > bestSim) {
        bestSim = res.similarity;
        bestKeyword = kw;
      }
    }
  }

  let matchedKeyword: string | null = null;
  let displayTag: string | null = null;
  let category: 'clutch' | 'round_win' | null = null;

  if (bestKeyword && bestSim >= minSimilarity) {
    matchedKeyword = bestKeyword;
    displayTag = bannerKeywordToDisplayTag(bestKeyword);
    category = 'round_win';
  }

  return {
    rawText,
    matchedKeyword,
    displayTag,
    category,
    similarity: bestSim,
    whiteRatio: gate.whiteRatio,
    transitions: gate.transitions,
    changeRatio: gate.changeRatio,
    gatePassed: gate.hasBannerContrast,
    previewDataUrl,
    durationMs: Math.round(performance.now() - t0),
  };
}
