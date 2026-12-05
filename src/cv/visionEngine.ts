import {
  CandidateMoment,
  ClipSource,
  CompiledTemplate,
  DetectedEvent,
  DetectionSource,
  DetectorRule,
  EventCategory,
  FrameRuleEvaluation,
  HighlightClip,
  HsvRange,
  MedalRingColor,
  NormalizedRect,
  ScaleScoreEntry,
  TemplateScaleLevel,
} from './types';
import {
  computeSobelGradients,
  getBuiltinTemplate,
  WORKING_FRAME_HEIGHT,
  WORKING_FRAME_WIDTH,
} from './templates';

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0.0001) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : (delta / max) * 100;
  const v = max * 100;
  return [h, s, v];
}

export function isHsvMatch(h: number, s: number, v: number, range: HsvRange): boolean {
  if (s < range.sMin || s > range.sMax) return false;
  if (v < range.vMin || v > range.vMax) return false;
  if (range.hMin <= range.hMax) return h >= range.hMin && h <= range.hMax;
  return h >= range.hMin || h <= range.hMax;
}

export function computeHsvMaskCoverage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  range: HsvRange
): number {
  const total = width * height;
  if (total === 0) return 0;

  let matched = 0;
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const [h, s, v] = rgbToHsv(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
    if (isHsvMatch(h, s, v, range)) matched++;
  }
  return matched / total;
}

/**
 * Checks whether a single RGB pixel belongs to a medal's outer metallic ring family:
 * - gold:   H in [32, 58], S >= 0.30, V >= 0.35
 * - red:    (H >= 342 || H <= 18), S >= 0.35, V >= 0.30
 * - silver: S <= 0.25, V in [0.35, 0.80]
 */
function matchesRingColorFamily(
  r: number,
  g: number,
  b: number,
  ringColor: MedalRingColor
): boolean {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  const v = max;
  const s = max === 0 ? 0 : delta / max;

  if (ringColor === 'silver') {
    return s <= 0.25 && v >= 0.35 && v <= 0.8;
  }

  let h = 0;
  if (delta > 0.0001) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;

  if (ringColor === 'gold') {
    return h >= 32 && h <= 58 && s >= 0.3 && v >= 0.35;
  }
  // red
  return (h >= 342 || h <= 18) && s >= 0.35 && v >= 0.3;
}

type GateStage = 0 | 1 | 2 | 3 | 4 | 5;

interface PatchEvalResult {
  score: number;
  stage: GateStage; // Higher = got further through gates before rejection (5 = passed all gates)
  rejectionReason?: string;
}

// Reusable 256-bin luminance histogram to compute exact 5th & 95th percentiles with zero GC churn
const lumHist = new Uint16Array(256);

/**
 * Evaluates a candidate patch inside the eroded downward-shield mask with:
 * 1. Hard Contrast Floor (luminance stdDev >= 28, p95-p05 >= 100, mean interior Sobel >= 22)
 * 2. Inner Emblem Core Gate (>= 12% bright white lum > 185 AND >= 8% dark outline lum < 75)
 * 3. Outer Metallic Ring Color Gate (>= 38% matching gold / red / silver ring family)
 * 4. Interior-only Directional Sobel (Gx, Gy) + Masked Grayscale ZNCC matcher
 */
function matchScaleBuffer(
  roiRgba: Uint8ClampedArray,
  roiGray: Float32Array,
  roiGrads: { gx: Float32Array; gy: Float32Array; mag: Float32Array },
  roiW: number,
  roiH: number,
  level: TemplateScaleLevel,
  useEdges: boolean,
  ringColor?: MedalRingColor
): { maxScore: number; bestX: number; bestY: number; rejectionReason?: string; deepestStage: GateStage } {
  const tw = level.width;
  const th = level.height;
  if (roiW < tw || roiH < th) {
    return {
      maxScore: 0,
      bestX: 0,
      bestY: 0,
      rejectionReason: 'Rejected: ROI smaller than medal template',
      deepestStage: 0,
    };
  }

  const mask = level.mask;
  const interiorMask = level.interiorMask;
  const coreMask = level.coreMask;
  const ringMask = level.ringMask;

  let maskCount = 0;
  let interiorCount = 0;
  let coreCount = 0;
  let ringCount = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) maskCount++;
    if (interiorMask[i]) interiorCount++;
    if (coreMask[i]) coreCount++;
    if (ringMask[i]) ringCount++;
  }
  if (maskCount < 12 || interiorCount < 8) {
    return {
      maxScore: 0,
      bestX: 0,
      bestY: 0,
      rejectionReason: 'Rejected: template mask too small',
      deepestStage: 0,
    };
  }

  const gxBuf = roiGrads.gx;
  const gyBuf = roiGrads.gy;
  const magBuf = roiGrads.mag;
  const tGx = level.gxVector;
  const tGy = level.gyVector;
  const tplGray = level.normalizedGray;

  const evalAt = (ox: number, oy: number): PatchEvalResult => {
    // --- GATE 1: Hard Contrast Floor inside eroded shield mask ---
    lumHist.fill(0);
    let lumSum = 0;
    let lumSqSum = 0;
    let magSum = 0;

    for (let y = 0; y < th; y++) {
      const rowOffset = (oy + y) * roiW + ox;
      const tRow = y * tw;
      for (let x = 0; x < tw; x++) {
        const ti = tRow + x;
        if (!mask[ti]) continue;
        const pIdx = rowOffset + x;
        const lum = roiGray[pIdx];
        lumSum += lum;
        lumSqSum += lum * lum;
        const bin = lum < 0 ? 0 : lum > 255 ? 255 : lum | 0;
        lumHist[bin]++;
        if (interiorMask[ti]) {
          magSum += magBuf[pIdx];
        }
      }
    }

    const meanLum = lumSum / maskCount;
    const variance = Math.max(0, lumSqSum / maskCount - meanLum * meanLum);
    const stdDev = Math.sqrt(variance);
    if (stdDev < 28) {
      return { score: 0, stage: 1, rejectionReason: 'Rejected: low contrast' };
    }

    // 5th and 95th percentile luminance dynamic range
    const p05Target = Math.max(1, Math.floor(maskCount * 0.05));
    const p95Target = Math.max(1, Math.ceil(maskCount * 0.95));
    let acc = 0;
    let p05 = 0;
    let p95 = 255;
    let found05 = false;
    for (let b = 0; b < 256; b++) {
      acc += lumHist[b];
      if (!found05 && acc >= p05Target) {
        p05 = b;
        found05 = true;
      }
      if (acc >= p95Target) {
        p95 = b;
        break;
      }
    }

    if (p95 - p05 < 100) {
      return { score: 0, stage: 1, rejectionReason: 'Rejected: low dynamic range' };
    }

    const meanMag = magSum / interiorCount;
    if (meanMag < 22) {
      return { score: 0, stage: 2, rejectionReason: 'Rejected: weak edges' };
    }

    // --- GATE 2: Inner Emblem Core (dist <= 0.55 radius) ---
    // Require >= 12% bright white pixels (lum > 185) AND >= 8% dark outline pixels (lum < 75)
    if (coreCount >= 6) {
      let brightCore = 0;
      let darkCore = 0;
      for (let y = 0; y < th; y++) {
        const rowOffset = (oy + y) * roiW + ox;
        const tRow = y * tw;
        for (let x = 0; x < tw; x++) {
          const ti = tRow + x;
          if (!coreMask[ti]) continue;
          const lum = roiGray[rowOffset + x];
          if (lum > 185) brightCore++;
          else if (lum < 75) darkCore++;
        }
      }
      if (brightCore / coreCount < 0.12 || darkCore / coreCount < 0.08) {
        return { score: 0, stage: 3, rejectionReason: 'Rejected: core white/dark ink missing' };
      }
    }

    // --- GATE 3: Outer Metallic Ring Color Gate (0.55..0.88 radius inside shield) ---
    // Require >= 38% of ring pixels to match the medal's ringColor family
    if (ringColor && ringCount >= 6) {
      let ringMatches = 0;
      for (let y = 0; y < th; y++) {
        const rowOffset = (oy + y) * roiW + ox;
        const tRow = y * tw;
        for (let x = 0; x < tw; x++) {
          const ti = tRow + x;
          if (!ringMask[ti]) continue;
          const rgbaIdx = (rowOffset + x) * 4;
          if (
            matchesRingColorFamily(
              roiRgba[rgbaIdx],
              roiRgba[rgbaIdx + 1],
              roiRgba[rgbaIdx + 2],
              ringColor
            )
          ) {
            ringMatches++;
          }
        }
      }
      if (ringMatches / ringCount < 0.38) {
        return {
          score: 0,
          stage: 4,
          rejectionReason: `Rejected: ring color mismatch (${ringColor})`,
        };
      }
    }

    // --- ALL 3 GATES PASSED: Compute Interior-Only Directional Sobel + Masked Grayscale ZNCC ---
    let grayDot = 0;
    let grayPatchSq = 0;
    let gradDot = 0;
    let gradPatchSq = 0;

    for (let y = 0; y < th; y++) {
      const rowOffset = (oy + y) * roiW + ox;
      const tRow = y * tw;
      for (let x = 0; x < tw; x++) {
        const ti = tRow + x;
        if (!mask[ti]) continue;
        const pIdx = rowOffset + x;
        const diff = roiGray[pIdx] - meanLum;
        grayDot += diff * tplGray[ti];
        grayPatchSq += diff * diff;

        if (interiorMask[ti]) {
          const pgx = gxBuf[pIdx];
          const pgy = gyBuf[pIdx];
          gradDot += pgx * tGx[ti] + pgy * tGy[ti];
          gradPatchSq += pgx * pgx + pgy * pgy;
        }
      }
    }

    const grayDenom = Math.sqrt(grayPatchSq) * level.norm;
    const grayZncc = grayDenom > 0 ? Math.max(0, Math.min(1, grayDot / grayDenom)) : 0;

    if (!useEdges) {
      return { score: grayZncc, stage: 5 };
    }

    const gradDenom = Math.sqrt(gradPatchSq) * level.gradNorm;
    const dirGradScore = gradDenom > 0 ? Math.max(0, Math.min(1, gradDot / gradDenom)) : 0;

    // Combine interior directional Sobel correlation (70%) + eroded-shield grayscale ZNCC (30%)
    const combined = dirGradScore * 0.7 + grayZncc * 0.3;
    return { score: combined, stage: 5 };
  };

  let bestScore = 0;
  let bestX = 0;
  let bestY = 0;
  let deepestStage: GateStage = 0;
  let deepestReason: string | undefined = 'Rejected: low contrast';

  const maxOx = roiW - tw;
  const maxOy = roiH - th;
  const coarseStep = maxOx > 20 || maxOy > 20 ? 2 : 1;

  for (let oy = 0; oy <= maxOy; oy += coarseStep) {
    for (let ox = 0; ox <= maxOx; ox += coarseStep) {
      const res = evalAt(ox, oy);
      if (res.stage > deepestStage) {
        deepestStage = res.stage;
        deepestReason = res.rejectionReason;
      }
      if (res.score > bestScore) {
        bestScore = res.score;
        bestX = ox;
        bestY = oy;
      }
    }
  }

  if (coarseStep > 1 && bestScore > 0) {
    const refineMinX = Math.max(0, bestX - coarseStep);
    const refineMaxX = Math.min(maxOx, bestX + coarseStep);
    const refineMinY = Math.max(0, bestY - coarseStep);
    const refineMaxY = Math.min(maxOy, bestY + coarseStep);

    for (let oy = refineMinY; oy <= refineMaxY; oy++) {
      for (let ox = refineMinX; ox <= refineMaxX; ox++) {
        const res = evalAt(ox, oy);
        if (res.score > bestScore) {
          bestScore = res.score;
          bestX = ox;
          bestY = oy;
        }
      }
    }
  }

  return {
    maxScore: bestScore,
    bestX,
    bestY,
    rejectionReason: deepestStage === 5 ? undefined : deepestReason,
    deepestStage,
  };
}

export function matchTemplateMultiScale(
  roiRgba: Uint8ClampedArray,
  roiGray: Float32Array,
  roiGrads: { gx: Float32Array; gy: Float32Array; mag: Float32Array },
  roiW: number,
  roiH: number,
  template: CompiledTemplate,
  multiScale: boolean,
  useEdges: boolean,
  ringColor?: MedalRingColor
): {
  maxScore: number;
  bestX: number;
  bestY: number;
  matchedScale: number;
  matchedW: number;
  matchedH: number;
  scaleScores: ScaleScoreEntry[];
  rejectionReason?: string;
} {
  const levels = multiScale
    ? template.scales
    : template.scales.filter((l) => l.scale === 1.0);
  const activeLevels = levels.length > 0 ? levels : template.scales;

  let bestScore = 0;
  let bestX = 0;
  let bestY = 0;
  let matchedScale = 1.0;
  let matchedW = template.width;
  let matchedH = template.height;
  let deepestStage: GateStage = 0;
  let deepestReason: string | undefined;
  const scaleScores: ScaleScoreEntry[] = [];

  for (const level of activeLevels) {
    const res = matchScaleBuffer(
      roiRgba,
      roiGray,
      roiGrads,
      roiW,
      roiH,
      level,
      useEdges,
      ringColor
    );
    scaleScores.push({ scale: level.scale, score: res.maxScore });
    if (res.deepestStage > deepestStage) {
      deepestStage = res.deepestStage;
      deepestReason = res.rejectionReason;
    }
    if (res.maxScore > bestScore) {
      bestScore = res.maxScore;
      bestX = res.bestX;
      bestY = res.bestY;
      matchedScale = level.scale;
      matchedW = level.width;
      matchedH = level.height;
    }
  }

  return {
    maxScore: bestScore,
    bestX,
    bestY,
    matchedScale,
    matchedW,
    matchedH,
    scaleScores,
    rejectionReason: bestScore > 0 ? undefined : deepestReason,
  };
}

let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

function getScratchContext(w: number, h: number): CanvasRenderingContext2D | null {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;
  return scratchCtx;
}

export function evaluateFrameCV(
  source: HTMLCanvasElement | HTMLVideoElement,
  rules: DetectorRule[],
  customTemplates: Record<string, CompiledTemplate>,
  includeDisabled = false
): FrameRuleEvaluation[] {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!srcW || !srcH) return [];

  // Normalize working resolution to 480x270 (for 16:9) so template baseSize = round(workingH * medalHeightRatio)
  // aligns 1:1 with the ROI pixels regardless of 720p / 1080p / 4K source video resolution.
  const workBaseH = WORKING_FRAME_HEIGHT;
  const workBaseW = Math.max(240, Math.round((srcW / srcH) * workBaseH));
  const results: FrameRuleEvaluation[] = [];

  for (const rule of rules) {
    if (!rule.enabled && !includeDisabled) continue;

    const sx = Math.max(0, Math.floor(rule.roi.x * srcW));
    const sy = Math.max(0, Math.floor(rule.roi.y * srcH));
    const sw = Math.max(8, Math.floor(rule.roi.w * srcW));
    const sh = Math.max(8, Math.floor(rule.roi.h * srcH));

    const roiW = Math.max(24, Math.min(220, Math.round(rule.roi.w * workBaseW)));
    const roiH = Math.max(24, Math.min(180, Math.round(rule.roi.h * workBaseH)));

    const ctx = getScratchContext(roiW, roiH);
    if (!ctx) continue;

    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, roiW, roiH);
    const imgData = ctx.getImageData(0, 0, roiW, roiH);
    const rgba = imgData.data;

    const hsvCoverage = computeHsvMaskCoverage(rgba, roiW, roiH, rule.hsvRange);

    let nccScore = 0;
    let matchedScale = 1.0;
    let scaleScores: ScaleScoreEntry[] = [];
    let bestMatchBox: NormalizedRect | undefined;
    let rejectionReason: string | undefined;

    if (
      rule.method === 'edge_masked' ||
      rule.method === 'template_ncc' ||
      rule.method === 'hybrid'
    ) {
      const tpl =
        customTemplates[rule.id] ??
        (rule.builtinTemplate ? getBuiltinTemplate(rule.builtinTemplate) : undefined);

      if (tpl) {
        const gray = new Float32Array(roiW * roiH);
        for (let i = 0; i < roiW * roiH; i++) {
          const idx = i * 4;
          gray[i] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
        }

        const useEdges = rule.method === 'edge_masked';
        const roiGrads = computeSobelGradients(gray, roiW, roiH);

        const match = matchTemplateMultiScale(
          rgba,
          gray,
          roiGrads,
          roiW,
          roiH,
          tpl,
          rule.multiScale !== false,
          useEdges,
          rule.ringColor
        );
        nccScore = match.maxScore;
        matchedScale = match.matchedScale;
        scaleScores = match.scaleScores;
        rejectionReason = match.rejectionReason;

        if (match.maxScore > 0) {
          bestMatchBox = {
            x: rule.roi.x + (match.bestX / roiW) * rule.roi.w,
            y: rule.roi.y + (match.bestY / roiH) * rule.roi.h,
            w: (match.matchedW / roiW) * rule.roi.w,
            h: (match.matchedH / roiH) * rule.roi.h,
          };
        }
      }
    }

    let triggered = false;
    if (rule.method === 'hsv_mask') {
      triggered = hsvCoverage >= rule.hsvMinCoverage;
      if (!triggered) rejectionReason = 'Rejected: HSV color coverage too low';
    } else if (rule.method === 'template_ncc' || rule.method === 'edge_masked') {
      triggered = nccScore >= rule.nccThreshold;
      if (!triggered && !rejectionReason) {
        rejectionReason = `Below threshold (${nccScore.toFixed(2)} < ${rule.nccThreshold.toFixed(2)})`;
      }
    } else {
      triggered =
        (nccScore >= rule.nccThreshold && hsvCoverage >= rule.hsvMinCoverage * 0.35) ||
        (hsvCoverage >= rule.hsvMinCoverage * 1.45 && nccScore >= rule.nccThreshold * 0.78);
      if (!triggered && !rejectionReason) {
        rejectionReason = 'Below hybrid ZNCC + HSV threshold';
      }
    }

    if (triggered) {
      rejectionReason = undefined;
    }

    results.push({
      ruleId: rule.id,
      ruleName: rule.name,
      category: rule.category,
      nccScore,
      matchedScale,
      scaleScores,
      hsvCoverage,
      triggered,
      rejectionReason,
      roi: rule.roi,
      bestMatchBox,
      color: rule.color,
    });
  }

  return results;
}

/**
 * Stationary Confirmation Guard helper:
 * Given a medal hit at `prevBox` on frame `t`, re-checks the exact same (x, y) ± 4px
 * working-frame box on frame `t + 0.35s`. Drops transient 3D map geometry during camera turns.
 */
export function verifyMedalStationaryAtBox(
  source: HTMLCanvasElement | HTMLVideoElement,
  rule: DetectorRule,
  customTemplates: Record<string, CompiledTemplate>,
  prevBox: NormalizedRect
): FrameRuleEvaluation | null {
  const padX = 4 / WORKING_FRAME_WIDTH;
  const padY = 4 / WORKING_FRAME_HEIGHT;

  const x = Math.max(0, prevBox.x - padX);
  const y = Math.max(0, prevBox.y - padY);
  const right = Math.min(1, prevBox.x + prevBox.w + padX);
  const bottom = Math.min(1, prevBox.y + prevBox.h + padY);

  const tightenedRule: DetectorRule = {
    ...rule,
    enabled: true,
    roi: {
      x,
      y,
      w: Math.max(0.02, right - x),
      h: Math.max(0.02, bottom - y),
    },
    // Allow a small fade-out margin (+0.35s after initial peak) while enforcing all 3 gates
    nccThreshold: Math.max(0.55, rule.nccThreshold * 0.9),
  };

  const evals = evaluateFrameCV(source, [tightenedRule], customTemplates, true);
  return evals[0] ?? null;
}

export function renderHsvMaskPreview(
  source: HTMLCanvasElement | HTMLVideoElement,
  roi: NormalizedRect,
  hsvRange: HsvRange,
  targetCanvas: HTMLCanvasElement
) {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!srcW || !srcH) return;

  const w = targetCanvas.width;
  const h = targetCanvas.height;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const sx = Math.max(0, Math.floor(roi.x * srcW));
  const sy = Math.max(0, Math.floor(roi.y * srcH));
  const sw = Math.max(8, Math.floor(roi.w * srcW));
  const sh = Math.max(8, Math.floor(roi.h * srcH));

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h);
  const d = frame.data;

  for (let i = 0; i < d.length; i += 4) {
    const [hue, sat, val] = rgbToHsv(d[i], d[i + 1], d[i + 2]);
    if (isHsvMatch(hue, sat, val, hsvRange)) {
      d[i] = 255;
      d[i + 1] = 84;
      d[i + 2] = 32;
      d[i + 3] = 255;
    } else {
      const dim = Math.round((d[i] + d[i + 1] + d[i + 2]) * 0.1);
      d[i] = dim;
      d[i + 1] = dim;
      d[i + 2] = dim;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(frame, 0, 0);
}

/**
 * 0.05ms Defuse Alive-Pip Clutch Counter for Critical Ops Renewed.
 * Samples a 6x10px box around each of the 5 left and 5 right pip centers.
 * A pip counts as ALIVE if >= 35% of pixels in its 6x10px box have HSV saturation > 0.30 and value > 0.43.
 * If one team has 1 pip alive and the opposing team has >= 2 pips alive (and both teams have >= 1 lit pip,
 * confirming Defuse mode rather than TDM), tags clutchContext as "1vX" (1v2..1v5).
 */
let pipScratchCanvas: HTMLCanvasElement | null = null;
let pipScratchCtx: CanvasRenderingContext2D | null = null;

export function inspectDefuseAlivePips(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  leftPips: { x: number; y: number }[],
  rightPips: { x: number; y: number }[]
): {
  leftAlive: number;
  rightAlive: number;
  leftStates: boolean[];
  rightStates: boolean[];
  isDefuseActive: boolean;
  clutchContext?: string;
} {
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

  const empty = {
    leftAlive: 0,
    rightAlive: 0,
    leftStates: leftPips.map(() => false),
    rightStates: rightPips.map(() => false),
    isDefuseActive: false,
  };
  if (!srcW || !srcH) return empty;

  const pipW = 6;
  const pipH = 10;
  if (!pipScratchCanvas) {
    pipScratchCanvas = document.createElement('canvas');
    pipScratchCanvas.width = pipW;
    pipScratchCanvas.height = pipH;
    pipScratchCtx = pipScratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!pipScratchCtx) return empty;

  // Proportional 6x10px box relative to 1280x720 reference so 720p/1080p/4K sample the exact pip bar
  const boxSrcW = Math.max(4, Math.round((pipW / 1280) * srcW));
  const boxSrcH = Math.max(6, Math.round((pipH / 720) * srcH));
  const halfW = boxSrcW / 2;
  const halfH = boxSrcH / 2;
  const pixelCount = pipW * pipH;

  const checkPip = (pt: { x: number; y: number }): boolean => {
    const sx = Math.max(0, Math.min(srcW - boxSrcW, Math.round(pt.x * srcW - halfW)));
    const sy = Math.max(0, Math.min(srcH - boxSrcH, Math.round(pt.y * srcH - halfH)));
    pipScratchCtx!.drawImage(source, sx, sy, boxSrcW, boxSrcH, 0, 0, pipW, pipH);
    const { data } = pipScratchCtx!.getImageData(0, 0, pipW, pipH);

    let alivePixels = 0;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const rn = data[idx] / 255;
      const gn = data[idx + 1] / 255;
      const bn = data[idx + 2] / 255;
      const max = Math.max(rn, gn, bn);
      const min = Math.min(rn, gn, bn);
      const v = max;
      const s = max === 0 ? 0 : (max - min) / max;
      if (s > 0.3 && v > 0.43) alivePixels++;
    }
    return alivePixels / pixelCount >= 0.35;
  };

  const leftStates = leftPips.map(checkPip);
  const rightStates = rightPips.map(checkPip);
  const leftAlive = leftStates.filter(Boolean).length;
  const rightAlive = rightStates.filter(Boolean).length;
  const isDefuseActive = leftAlive >= 1 && rightAlive >= 1;

  let clutchContext: string | undefined;
  if (isDefuseActive) {
    if (leftAlive === 1 && rightAlive >= 2) {
      clutchContext = `1v${rightAlive}`;
    } else if (rightAlive === 1 && leftAlive >= 2) {
      clutchContext = `1v${leftAlive}`;
    }
  }

  return {
    leftAlive,
    rightAlive,
    leftStates,
    rightStates,
    isDefuseActive,
    clutchContext,
  };
}

/**
 * Builds structured CandidateMoment records from raw local signals.
 */
export function buildCandidateMoments(events: DetectedEvent[]): CandidateMoment[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.timestampSec - b.timestampSec);
  const grouped: DetectedEvent[][] = [];
  let current: DetectedEvent[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].timestampSec - current[current.length - 1].timestampSec <= 2.2) {
      current.push(sorted[i]);
    } else {
      grouped.push(current);
      current = [sorted[i]];
    }
  }
  grouped.push(current);

  return grouped.map((bucket, idx) => {
    const signals = Array.from(new Set(bucket.map((e) => e.source)));
    const medalOcrEvent = bucket.find((e) => e.source === 'medal_ocr');
    const ocrEvent = bucket.find((e) => e.source === 'ocr');
    const bannerEvent = bucket.find((e) => e.source === 'banner');
    const audioEvent = bucket.find((e) => e.source === 'audio');
    const primary = bannerEvent ?? medalOcrEvent ?? ocrEvent ?? bucket[0];
    return {
      id: `cand-${idx + 1}-${Math.round(primary.timestampSec * 100)}`,
      timestampSec: primary.timestampSec,
      signals,
      primaryCategory: primary.category,
      confidence: Math.max(...bucket.map((e) => e.nccScore)),
      ocrText: bannerEvent?.detailText ?? ocrEvent?.detailText ?? medalOcrEvent?.detailText,
      medalBadge: bucket.find((e) => e.medalBadge)?.medalBadge ?? medalOcrEvent?.tag,
      clutchContext: bucket.find((e) => e.clutchContext)?.clutchContext,
      audioEnergy: audioEvent?.nccScore,
      verifiedBy: 'local',
    };
  });
}

const KILL_CATEGORIES: ReadonlySet<EventCategory> = new Set([
  'kill',
  'headshot',
  'multi_kill',
  'ace',
  'noscope',
  'knife',
  'wallbang',
]);

function normalizeRoundWinTag(ev: DetectedEvent): string {
  if (ev.tag && ev.tag.trim().length > 0) return ev.tag;
  const txt = (ev.detailText || '').toUpperCase();
  if (txt.includes('COALITION')) return 'Coalition Win';
  if (txt.includes('BREACH')) return 'Breach Win';
  if (txt.includes('VICTORY') || txt.includes('MATCH WON')) return 'Victory';
  return 'Round Win';
}

function collectClipSources(cluster: DetectedEvent[], hasClutchContext: boolean): ClipSource[] {
  const set = new Set<ClipSource>();
  for (const ev of cluster) {
    if (ev.fusedSources) {
      for (const s of ev.fusedSources) set.add(s);
    }
    if (ev.source === 'medal_ocr') set.add('medal_ocr');
    else if (ev.source === 'ocr') set.add('killfeed');
    else if (ev.source === 'banner') set.add('banner_ocr');
    else if (ev.source === 'audio') set.add('audio');
    if (ev.medalBadge || ev.medalTag) set.add('medal_ocr');
  }
  if (hasClutchContext) set.add('alive_pips');

  const order: ClipSource[] = ['medal_ocr', 'killfeed', 'banner_ocr', 'alive_pips', 'audio'];
  return order.filter((s) => set.has(s));
}

function countUniqueVisualKills(evList: DetectedEvent[]): {
  uniqueKills: number;
  effectiveKills: number;
} {
  const visual = evList.filter((e) => e.source !== 'audio');
  const killEvents = visual.filter((e) => KILL_CATEGORIES.has(e.category));
  let uniqueKills = 0;
  let lastKillT = -999;
  for (const ke of killEvents) {
    if (ke.timestampSec - lastKillT >= 1.4) {
      uniqueKills++;
      lastKillT = ke.timestampSec;
    }
  }
  const maxStreakFromLabel = Math.max(0, ...visual.map((e) => e.streakCount ?? 0));
  return {
    uniqueKills,
    effectiveKills: Math.max(uniqueKills, maxStreakFromLabel),
  };
}

/**
 * Round-scoped multi-kill & Ace clustering for Critical Ops Ranked Defuse & TDM:
 * - Tracks kills per round (resets whenever a "round_win" event occurs or gap > 45s between kills).
 * - Keeps standard mergeWindowSec (6.0s) for isolated 1K/2K kills.
 * - If a round accumulates >= 3 local-player kills (or a 1vX clutch is active) within <= 32s before
 *   a "round_win", merges the round's kills + round_win into one continuous clip labeled accurately
 *   by total round kills ("3K Round", "4K Round", "5K Ace", plus "Wallbang" / "Headshot" / win pills).
 * - When `createAudioOnlyClips` is false (default), audio peaks NEVER create standalone clips;
 *   they only attach to and boost confidence of overlapping visual clips (±3.0s).
 */
export function clusterEventsIntoClips(
  events: DetectedEvent[],
  options: {
    gameId: string;
    gameName: string;
    durationSec: number;
    preRollSec: number;
    postRollSec: number;
    mergeWindowSec: number;
    createAudioOnlyClips?: boolean;
  }
): HighlightClip[] {
  if (events.length === 0) return [];
  const allowAudioOnly = Boolean(options.createAudioOnlyClips);

  const audioEvents = events.filter((e) => e.source === 'audio');
  const clusterInput = allowAudioOnly
    ? events
    : events.filter((e) => e.source !== 'audio');

  if (clusterInput.length === 0) return [];

  const sorted = [...clusterInput].sort((a, b) => a.timestampSec - b.timestampSec);

  // Step 1: Partition chronological events into rounds (reset on round_win or > 45s gap between kills)
  const rounds: DetectedEvent[][] = [];
  let roundBuf: DetectedEvent[] = [];
  let lastKillInRoundSec = -999;

  for (const ev of sorted) {
    const isVisualKill = ev.source !== 'audio' && KILL_CATEGORIES.has(ev.category);
    if (isVisualKill) {
      if (
        roundBuf.length > 0 &&
        lastKillInRoundSec > -900 &&
        ev.timestampSec - lastKillInRoundSec > 45.0
      ) {
        rounds.push(roundBuf);
        roundBuf = [];
        lastKillInRoundSec = -999;
      }
      lastKillInRoundSec = ev.timestampSec;
    }

    roundBuf.push(ev);

    if (ev.category === 'round_win') {
      rounds.push(roundBuf);
      roundBuf = [];
      lastKillInRoundSec = -999;
    }
  }
  if (roundBuf.length > 0) rounds.push(roundBuf);

  interface BuiltCluster {
    events: DetectedEvent[];
    isRoundScopedMerge: boolean;
  }

  const clusterWithStandardWindow = (list: DetectedEvent[]): BuiltCluster[] => {
    const out: BuiltCluster[] = [];
    let current: DetectedEvent[] = [];

    for (let i = 0; i < list.length; i++) {
      const next = list[i];

      if (current.length === 0) {
        current = [next];
        if (next.category === 'round_win') {
          out.push({ events: current, isRoundScopedMerge: false });
          current = [];
        }
        continue;
      }

      const prev = current[current.length - 1];
      const hasClutchContext =
        current.some((e) => Boolean(e.clutchContext)) || Boolean(next.clutchContext);

      const isBannerAfterKills =
        next.category === 'round_win' &&
        current.some((e) => KILL_CATEGORIES.has(e.category) && e.source !== 'audio');

      const effectiveWindow = hasClutchContext
        ? Math.max(options.mergeWindowSec, 26.0)
        : isBannerAfterKills
        ? Math.max(options.mergeWindowSec, 9.0)
        : options.mergeWindowSec;

      if (next.timestampSec - prev.timestampSec <= effectiveWindow) {
        current.push(next);
        if (next.category === 'round_win') {
          out.push({ events: current, isRoundScopedMerge: false });
          current = [];
        }
      } else {
        out.push({ events: current, isRoundScopedMerge: false });
        if (next.category === 'round_win') {
          out.push({ events: [next], isRoundScopedMerge: false });
          current = [];
        } else {
          current = [next];
        }
      }
    }
    if (current.length > 0) {
      out.push({ events: current, isRoundScopedMerge: false });
    }
    return out;
  };

  // Step 2: Within each round, merge >=3 kills or 1vX clutch within <=32s before round_win
  const clusters: BuiltCluster[] = [];

  for (const roundEvents of rounds) {
    const lastEv = roundEvents[roundEvents.length - 1];
    const roundWinEv = lastEv?.category === 'round_win' ? lastEv : null;

    if (roundWinEv) {
      const windowCutoff = roundWinEv.timestampSec - 32.0;
      const beforeWindow = roundEvents.filter((e) => e.timestampSec < windowCutoff);
      const inWindow = roundEvents.filter((e) => e.timestampSec >= windowCutoff);

      const { effectiveKills: windowKills } = countUniqueVisualKills(inWindow);
      const hasClutchInWindow = inWindow.some((e) => Boolean(e.clutchContext));

      if (windowKills >= 3 || (hasClutchInWindow && windowKills >= 1)) {
        if (beforeWindow.length > 0) {
          clusters.push(...clusterWithStandardWindow(beforeWindow));
        }
        clusters.push({
          events: inWindow,
          isRoundScopedMerge: windowKills >= 3,
        });
        continue;
      }
    }

    clusters.push(...clusterWithStandardWindow(roundEvents));
  }

  return clusters.map(({ events: rawCluster, isRoundScopedMerge }, idx) => {
    const firstVisualTime = rawCluster[0].timestampSec;
    const lastVisualTime = rawCluster[rawCluster.length - 1].timestampSec;

    // If audio-only clips are OFF, still attach overlapping audio peaks (±3.0s) to boost confidence
    const cluster = [...rawCluster];
    if (!allowAudioOnly && audioEvents.length > 0) {
      for (const ae of audioEvents) {
        if (ae.timestampSec >= firstVisualTime - 3.0 && ae.timestampSec <= lastVisualTime + 3.0) {
          cluster.push(ae);
        }
      }
    }

    const startSec = Math.max(0, Number((firstVisualTime - options.preRollSec).toFixed(2)));
    const endSec = Math.min(
      options.durationSec,
      Number((lastVisualTime + options.postRollSec).toFixed(2))
    );

    const visualEvents = cluster.filter((e) => e.source !== 'audio');
    const audioOnly = visualEvents.length === 0;

    const { effectiveKills } = countUniqueVisualKills(visualEvents);

    const clutchContexts = visualEvents
      .map((e) => e.clutchContext)
      .filter((c): c is string => Boolean(c));
    const bestClutchContext =
      clutchContexts.sort((a, b) => {
        const na = Number(a.replace('1v', '')) || 0;
        const nb = Number(b.replace('1v', '')) || 0;
        return nb - na;
      })[0] ?? undefined;

    const hasHeadshot = visualEvents.some(
      (e) => e.category === 'headshot' || e.medalTag === 'headshot' || e.tag === 'Headshot'
    );
    const hasWallbang = visualEvents.some(
      (e) => e.category === 'wallbang' || e.medalTag === 'wallbang' || e.tag === 'Wallbang'
    );
    const hasNoScope = visualEvents.some(
      (e) => e.category === 'noscope' || e.medalTag === 'noscope' || e.tag === 'No-Scope'
    );
    const hasKnife = visualEvents.some(
      (e) => e.category === 'knife' || e.medalTag === 'knife' || e.tag === 'Knife'
    );
    const hasAce =
      visualEvents.some((e) => e.category === 'ace' || e.medalTag === 'ace') ||
      effectiveKills >= 5;
    const roundWinEvent = visualEvents.find((e) => e.category === 'round_win');
    const hasRoundWin = Boolean(roundWinEvent);
    const hasVictory = visualEvents.some((e) => e.category === 'victory');
    const hasDeath = visualEvents.some((e) => e.category === 'death');

    // Build structured tags[] array for pill badges, titles, captions & strict tab filters
    const tags: string[] = [];
    const addTag = (t: string) => {
      if (t && !tags.includes(t)) tags.push(t);
    };

    if (audioOnly) {
      addTag('Audio Peak');
    } else {
      if (bestClutchContext) addTag(`${bestClutchContext} Clutch`);
      if (hasAce) addTag('5K Ace');
      else if (effectiveKills >= 4) addTag(isRoundScopedMerge || hasRoundWin ? '4K Round' : '4K Quad');
      else if (effectiveKills === 3) addTag(isRoundScopedMerge || hasRoundWin ? '3K Round' : '3K Triple');
      else if (effectiveKills === 2) addTag('2K Double');

      if (hasHeadshot) addTag('Headshot');
      if (hasWallbang) addTag('Wallbang');
      if (hasNoScope) addTag('No-Scope');
      if (hasKnife) addTag('Knife');

      if (
        effectiveKills >= 1 &&
        !hasAce &&
        effectiveKills < 2 &&
        !hasHeadshot &&
        !hasWallbang &&
        !hasNoScope &&
        !hasKnife
      ) {
        addTag('Kill');
      }

      if (roundWinEvent) addTag(normalizeRoundWinTag(roundWinEvent));
      else if (hasVictory) addTag('Victory');

      if (hasDeath) addTag('Death');

      if (tags.length === 0) {
        addTag(visualEvents[0]?.tag ?? visualEvents[0]?.ruleName ?? 'Highlight');
      }
    }

    const sources = collectClipSources(cluster, Boolean(bestClutchContext));
    const signals: DetectionSource[] = Array.from(new Set(cluster.map((e) => e.source)));

    let primaryCategory: EventCategory = visualEvents[0]?.category ?? 'kill';
    if (audioOnly) {
      primaryCategory = 'custom';
    } else if (bestClutchContext) {
      primaryCategory = 'clutch';
    } else if (hasAce) {
      primaryCategory = 'ace';
    } else if (effectiveKills >= 2) {
      primaryCategory = 'multi_kill';
    } else if (hasWallbang) {
      primaryCategory = 'wallbang';
    } else if (hasNoScope) {
      primaryCategory = 'noscope';
    } else if (hasKnife) {
      primaryCategory = 'knife';
    } else if (hasHeadshot) {
      primaryCategory = 'headshot';
    } else if (hasRoundWin) {
      primaryCategory = 'round_win';
    } else if (hasVictory) {
      primaryCategory = 'victory';
    } else if (hasDeath && effectiveKills === 0) {
      primaryCategory = 'death';
    } else if (effectiveKills >= 1) {
      primaryCategory = 'kill';
    }

    const title = audioOnly
      ? 'High-Energy Gunfight Spike'
      : tags.slice(0, 3).join(' · ') || `Highlight #${idx + 1}`;

    const caption = audioOnly
      ? 'HIGH-ENERGY GUNFIGHT'
      : tags
          .slice(0, 3)
          .map((t) => t.toUpperCase())
          .join(' · ');

    const peakNcc = Math.max(...cluster.map((e) => e.nccScore));
    const peakHsv = Math.max(...cluster.map((e) => e.hsvCoverage));

    return {
      id: `clip-${idx + 1}-${Math.round(firstVisualTime * 100)}`,
      title,
      gameId: options.gameId,
      gameName: options.gameName,
      startSec,
      endSec: Math.max(startSec + 2, endSec),
      events: cluster,
      primaryCategory,
      caption,
      inMontage: idx < 3 && primaryCategory !== 'death' && !audioOnly,
      aspectPreset: '9:16-split',
      peakNcc,
      peakHsv,
      signals,
      sources,
      tags,
      clutchContext: bestClutchContext,
    };
  });
}

export function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  const whole = Math.floor(rem);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}`;
  }
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}
