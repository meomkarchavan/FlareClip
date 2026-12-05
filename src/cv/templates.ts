import {
  BuiltinTemplateKey,
  CompiledTemplate,
  HsvRange,
  NormalizedRect,
  TemplateScaleLevel,
} from './types';

export const TEMPLATE_SCALES = [0.85, 1.0, 1.15] as const;
export const DEFAULT_MEDAL_HEIGHT_RATIO = 0.085;
export const WORKING_FRAME_WIDTH = 480;
export const WORKING_FRAME_HEIGHT = 270;

/**
 * Computes the normalized template base pixel height relative to working frame height.
 * Defaults to medalHeightRatio = 0.085, overridden automatically on Crop on Video.
 */
export function computeMedalBaseSize(
  workingHeight = WORKING_FRAME_HEIGHT,
  medalHeightRatio = DEFAULT_MEDAL_HEIGHT_RATIO
): number {
  const ratio = Math.max(0.035, Math.min(0.28, medalHeightRatio || DEFAULT_MEDAL_HEIGHT_RATIO));
  return Math.max(16, Math.min(64, Math.round(workingHeight * ratio)));
}

/**
 * Eroded downward-pointing pentagon shield polygon (12% inward erosion from square PNG bounds)
 * so opaque gray square corners and outer border rims of Critical Ops Renewed PNGs never enter matching.
 */
const ERODED_SHIELD_VERTICES: ReadonlyArray<readonly [number, number]> = [
  [0.14, 0.12],
  [0.86, 0.12],
  [0.86, 0.56],
  [0.5, 0.88],
  [0.14, 0.56],
];

function isPointInPolygon(
  px: number,
  py: number,
  poly: ReadonlyArray<readonly [number, number]>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Builds the eroded downward-pointing shield polygon mask plus:
 * - `interiorMask`: pixels whose full 3x3 neighborhood lies inside `mask` (for interior-only Sobel)
 * - `coreMask`: inner emblem core (normalized distance <= 0.55 of shield radius)
 * - `ringMask`: outer metallic ring (0.55 < normalized distance <= 0.88 inside shield mask)
 */
export function buildDownwardShieldMasks(
  w: number,
  h: number
): {
  mask: Uint8Array;
  interiorMask: Uint8Array;
  coreMask: Uint8Array;
  ringMask: Uint8Array;
} {
  const count = w * h;
  const mask = new Uint8Array(count);
  const interiorMask = new Uint8Array(count);
  const coreMask = new Uint8Array(count);
  const ringMask = new Uint8Array(count);

  let cxSum = 0;
  let cySum = 0;
  let maskCount = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      if (isPointInPolygon(nx, ny, ERODED_SHIELD_VERTICES)) {
        const idx = y * w + x;
        mask[idx] = 1;
        cxSum += nx;
        cySum += ny;
        maskCount++;
      }
    }
  }

  // Interior-only mask: all 9 pixels in the 3x3 neighborhood must be inside `mask`
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const row = y * w;
      if (
        mask[row - w + x - 1] &&
        mask[row - w + x] &&
        mask[row - w + x + 1] &&
        mask[row + x - 1] &&
        mask[row + x] &&
        mask[row + x + 1] &&
        mask[row + w + x - 1] &&
        mask[row + w + x] &&
        mask[row + w + x + 1]
      ) {
        interiorMask[row + x] = 1;
      }
    }
  }

  const cx = maskCount > 0 ? cxSum / maskCount : 0.5;
  const cy = maskCount > 0 ? cySum / maskCount : 0.44;
  // Shield semi-axes relative to eroded polygon bounds (width 0.72 -> rx ~0.36, height 0.76 -> ry ~0.38)
  const rx = 0.36;
  const ry = 0.38;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!mask[idx]) continue;
      const nx = (x + 0.5) / w;
      const d = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
      if (d <= 0.55) {
        coreMask[idx] = 1;
      } else if (d <= 0.88) {
        ringMask[idx] = 1;
      }
    }
  }

  return { mask, interiorMask, coreMask, ringMask };
}

/**
 * Computes 3x3 Sobel directional gradients (Gx, Gy) and normalized magnitude (0..255 scale).
 * If `interiorMask` is provided, gradients are computed ONLY on pixels whose full 3x3
 * neighborhood lies inside the shield mask; all outside pixels are explicitly zeroed.
 */
export function computeSobelGradients(
  gray: Float32Array,
  w: number,
  h: number,
  interiorMask?: Uint8Array
): { gx: Float32Array; gy: Float32Array; mag: Float32Array } {
  const count = w * h;
  const gxOut = new Float32Array(count);
  const gyOut = new Float32Array(count);
  const magOut = new Float32Array(count);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (interiorMask && !interiorMask[idx]) continue;

      const tl = gray[row - w + x - 1];
      const tc = gray[row - w + x];
      const tr = gray[row - w + x + 1];
      const ml = gray[row + x - 1];
      const mr = gray[row + x + 1];
      const bl = gray[row + w + x - 1];
      const bc = gray[row + w + x];
      const br = gray[row + w + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      gxOut[idx] = gx;
      gyOut[idx] = gy;
      // Normalized Sobel gradient magnitude (~0..255 luminance contrast scale)
      magOut[idx] = Math.hypot(gx, gy) * 0.25;
    }
  }
  return { gx: gxOut, gy: gyOut, mag: magOut };
}

export function computeSobelMagnitude(
  gray: Float32Array,
  w: number,
  h: number,
  interiorMask?: Uint8Array
): Float32Array {
  return computeSobelGradients(gray, w, h, interiorMask).mag;
}

export function drawTemplateSymbol(
  ctx: CanvasRenderingContext2D,
  key: BuiltinTemplateKey,
  cx: number,
  cy: number,
  size: number
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = size * 0.44;

  if (key === 'kill-skull') {
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.06, 0, Math.PI * 2);
    ctx.fillStyle = '#D92626';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, size * 0.06);
    ctx.strokeStyle = '#FDE047';
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(0, -r * 0.12, r * 0.52, Math.PI * 0.85, Math.PI * 2.15);
    ctx.lineTo(r * 0.3, r * 0.45);
    ctx.lineTo(-r * 0.3, r * 0.45);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#18181B';
    ctx.beginPath();
    ctx.arc(-r * 0.2, -r * 0.08, r * 0.14, 0, Math.PI * 2);
    ctx.arc(r * 0.2, -r * 0.08, r * 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = Math.max(1, size * 0.045);
    ctx.beginPath();
    ctx.moveTo(-r * 0.1, r * 0.25);
    ctx.lineTo(-r * 0.1, r * 0.46);
    ctx.moveTo(r * 0.1, r * 0.25);
    ctx.lineTo(r * 0.1, r * 0.46);
    ctx.stroke();
  } else if (key === 'headshot-crosshair') {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
    ctx.fillStyle = '#EA580C';
    ctx.fill();

    ctx.strokeStyle = '#FFFBEB';
    ctx.lineWidth = Math.max(1.8, size * 0.085);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -r * 0.96);
    ctx.lineTo(0, -r * 0.34);
    ctx.moveTo(0, r * 0.34);
    ctx.lineTo(0, r * 0.96);
    ctx.moveTo(-r * 0.96, 0);
    ctx.lineTo(-r * 0.34, 0);
    ctx.moveTo(r * 0.34, 0);
    ctx.lineTo(r * 0.96, 0);
    ctx.stroke();

    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
  } else if (key === 'death-skull') {
    ctx.fillStyle = '#991B1B';
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.strokeStyle = '#FCA5A5';
    ctx.lineWidth = Math.max(2, size * 0.11);
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(-r * 0.62, -r * 0.62);
    ctx.lineTo(r * 0.62, r * 0.62);
    ctx.moveTo(r * 0.62, -r * 0.62);
    ctx.lineTo(-r * 0.62, r * 0.62);
    ctx.stroke();
  } else if (key === 'victory-crown') {
    ctx.fillStyle = '#18181B';
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, r * 0.48);
    ctx.lineTo(-r * 0.82, -r * 0.32);
    ctx.lineTo(-r * 0.3, r * 0.05);
    ctx.lineTo(0, -r * 0.62);
    ctx.lineTo(r * 0.3, r * 0.05);
    ctx.lineTo(r * 0.82, -r * 0.32);
    ctx.lineTo(r * 0.72, r * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FEF3C7';
    ctx.fillRect(-r * 0.72, r * 0.56, r * 1.44, r * 0.2);
  } else if (key === 'goal-flare') {
    ctx.fillStyle = '#C2410C';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    const spikes = 8;
    for (let i = 0; i < spikes * 2; i++) {
      const rad = i % 2 === 0 ? r * 0.85 : r * 0.34;
      const angle = (i * Math.PI) / spikes;
      const x = Math.cos(angle) * rad;
      const y = Math.sin(angle) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function buildScaleBuffer(
  canvas: HTMLCanvasElement,
  scale: number,
  baseSize: number
): TemplateScaleLevel {
  const aspect = canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 1;
  const clampedAspect = Math.max(0.55, Math.min(1.8, aspect));

  const targetH = Math.max(14, Math.round(baseSize * scale));
  const targetW = Math.max(14, Math.round(targetH * clampedAspect));

  const scaled = document.createElement('canvas');
  scaled.width = targetW;
  scaled.height = targetH;
  const sctx = scaled.getContext('2d', { willReadFrequently: true });
  const count = targetW * targetH;
  const { mask, interiorMask, coreMask, ringMask } = buildDownwardShieldMasks(targetW, targetH);

  if (!sctx) {
    return {
      scale,
      width: targetW,
      height: targetH,
      normalizedGray: new Float32Array(count),
      norm: 1,
      edgeVector: new Float32Array(count),
      edgeNorm: 1,
      gxVector: new Float32Array(count),
      gyVector: new Float32Array(count),
      gradNorm: 1,
      mask,
      interiorMask,
      coreMask,
      ringMask,
    };
  }

  sctx.clearRect(0, 0, targetW, targetH);
  sctx.drawImage(canvas, 0, 0, targetW, targetH);
  const { data } = sctx.getImageData(0, 0, targetW, targetH);
  const rawGray = new Float32Array(count);

  let sum = 0;
  let maskCount = 0;
  for (let i = 0; i < count; i++) {
    if (!mask[i]) {
      rawGray[i] = 0;
      continue;
    }
    const idx = i * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    rawGray[i] = lum;
    sum += lum;
    maskCount++;
  }

  // Zero-mean grayscale strictly inside eroded shield mask (outside pixels stay 0)
  const mean = sum / Math.max(1, maskCount);
  const normalizedGray = new Float32Array(count);
  let sqSum = 0;
  for (let i = 0; i < count; i++) {
    if (mask[i]) {
      const centered = rawGray[i] - mean;
      normalizedGray[i] = centered;
      sqSum += centered * centered;
    }
  }

  // Interior-only Sobel gradients: computed ONLY where the entire 3x3 neighborhood is inside `mask`
  const grads = computeSobelGradients(rawGray, targetW, targetH, interiorMask);
  const edgeVector = new Float32Array(count);
  const gxVector = new Float32Array(count);
  const gyVector = new Float32Array(count);
  let edgeSum = 0;
  let interiorCount = 0;
  let gradSq = 0;

  for (let i = 0; i < count; i++) {
    if (interiorMask[i]) {
      edgeSum += grads.mag[i];
      gxVector[i] = grads.gx[i];
      gyVector[i] = grads.gy[i];
      gradSq += grads.gx[i] * grads.gx[i] + grads.gy[i] * grads.gy[i];
      interiorCount++;
    }
  }

  const edgeMean = edgeSum / Math.max(1, interiorCount);
  let edgeSq = 0;
  for (let i = 0; i < count; i++) {
    if (interiorMask[i]) {
      const centered = grads.mag[i] - edgeMean;
      edgeVector[i] = centered;
      edgeSq += centered * centered;
    }
  }

  return {
    scale,
    width: targetW,
    height: targetH,
    normalizedGray,
    norm: Math.sqrt(sqSum) || 1,
    edgeVector,
    edgeNorm: Math.sqrt(edgeSq) || 1,
    gxVector,
    gyVector,
    gradNorm: Math.sqrt(gradSq) || 1,
    mask,
    interiorMask,
    coreMask,
    ringMask,
  };
}

export function compileTemplateFromCanvas(
  key: string,
  canvas: HTMLCanvasElement,
  baseSize = computeMedalBaseSize(),
  source: 'builtin' | 'calibrated' = 'calibrated'
): CompiledTemplate {
  const scales = TEMPLATE_SCALES.map((scale) => buildScaleBuffer(canvas, scale, baseSize));
  const primary = scales.find((s) => s.scale === 1.0) ?? scales[0];

  return {
    key,
    width: primary.width,
    height: primary.height,
    normalizedGray: primary.normalizedGray,
    norm: primary.norm,
    scales,
    source,
    dataUrl: canvas.toDataURL('image/png'),
  };
}

export function extractDominantHsvFromCanvas(canvas: HTMLCanvasElement): {
  hsvRange: HsvRange;
  suggestedMinCoverage: number;
} {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      hsvRange: { hMin: 0, hMax: 360, sMin: 20, sMax: 100, vMin: 35, vMax: 100 },
      suggestedMinCoverage: 0.06,
    };
  }

  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const total = width * height;
  const hueBins = new Uint32Array(36);
  let chromaticCount = 0;
  let satSum = 0;
  let valSum = 0;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const rn = data[idx] / 255;
    const gn = data[idx + 1] / 255;
    const bn = data[idx + 2] / 255;

    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const delta = max - min;
    const s = max === 0 ? 0 : (delta / max) * 100;
    const v = max * 100;

    if (s >= 28 && v >= 28) {
      let h = 0;
      if (delta > 0.0001) {
        if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
        else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
        else h = 60 * ((rn - gn) / delta + 4);
      }
      if (h < 0) h += 360;
      const bin = Math.min(35, Math.floor(h / 10));
      hueBins[bin]++;
      chromaticCount++;
      satSum += s;
      valSum += v;
    }
  }

  if (chromaticCount < total * 0.08) {
    return {
      hsvRange: { hMin: 0, hMax: 360, sMin: 0, sMax: 38, vMin: 68, vMax: 100 },
      suggestedMinCoverage: 0.06,
    };
  }

  let bestBin = 0;
  let bestCluster = 0;
  for (let b = 0; b < 36; b++) {
    const sum = hueBins[(b + 35) % 36] + hueBins[b] + hueBins[(b + 1) % 36];
    if (sum > bestCluster) {
      bestCluster = sum;
      bestBin = b;
    }
  }

  const centerHue = bestBin * 10 + 5;
  const hMin = (centerHue - 24 + 360) % 360;
  const hMax = (centerHue + 24) % 360;
  const avgSat = satSum / chromaticCount;
  const avgVal = valSum / chromaticCount;

  const sMin = Math.max(20, Math.round(avgSat - 30));
  const vMin = Math.max(25, Math.round(avgVal - 30));
  const chromaticRatio = chromaticCount / Math.max(1, total);
  const suggestedMinCoverage = Number(
    Math.max(0.03, Math.min(0.22, chromaticRatio * 0.25)).toFixed(2)
  );

  return {
    hsvRange: { hMin, hMax, sMin, sMax: 100, vMin, vMax: 100 },
    suggestedMinCoverage,
  };
}

export function computePaddedSearchRoi(cropRect: NormalizedRect): NormalizedRect {
  const padX = Math.max(0.008, Math.min(0.024, cropRect.w * 0.25));
  const padY = Math.max(0.01, Math.min(0.03, cropRect.h * 0.25));

  const x = Math.max(0, Number((cropRect.x - padX).toFixed(4)));
  const y = Math.max(0, Number((cropRect.y - padY).toFixed(4)));
  const right = Math.min(1, cropRect.x + cropRect.w + padX);
  const bottom = Math.min(1, cropRect.y + cropRect.h + padY);

  return {
    x,
    y,
    w: Math.max(0.02, Number((right - x).toFixed(4))),
    h: Math.max(0.02, Number((bottom - y).toFixed(4))),
  };
}

const builtinCache = new Map<BuiltinTemplateKey, CompiledTemplate>();

export function getBuiltinTemplate(key: BuiltinTemplateKey): CompiledTemplate {
  const existing = builtinCache.get(key);
  if (existing) return existing;

  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = 64;
  previewCanvas.height = 64;
  const ctx = previewCanvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, 64, 64);
    drawTemplateSymbol(ctx, key, 32, 32, 56);
  }

  const compiled = compileTemplateFromCanvas(key, previewCanvas, computeMedalBaseSize(), 'builtin');
  builtinCache.set(key, compiled);
  return compiled;
}

export async function compileTemplateFromDataUrl(
  key: string,
  dataUrl: string,
  baseSize = computeMedalBaseSize()
): Promise<{
  compiled: CompiledTemplate;
  extractedHsv: HsvRange;
  suggestedMinCoverage: number;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const aspect =
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? img.naturalWidth / img.naturalHeight
          : 1;
      const clampedAspect = Math.max(0.55, Math.min(1.8, aspect));
      canvas.height = 64;
      canvas.width = Math.max(36, Math.round(64 * clampedAspect));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not initialize canvas context'));
        return;
      }
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const compiled = compileTemplateFromCanvas(key, canvas, baseSize, 'calibrated');
      const { hsvRange, suggestedMinCoverage } = extractDominantHsvFromCanvas(canvas);
      resolve({ compiled, extractedHsv: hsvRange, suggestedMinCoverage });
    };
    img.onerror = () => reject(new Error('Failed to load template icon'));
    img.src = dataUrl;
  });
}
