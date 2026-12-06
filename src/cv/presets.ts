import { GamePreset, NormalizedPoint, NormalizedRect } from './types';

// Exact measured Critical Ops Renewed (16:9 / stretched PC & mobile) normalized HUD coordinates
export const CRITICAL_OPS_KILL_FEED_ROI: NormalizedRect = {
  x: 0.65,
  y: 0.22,
  w: 0.345,
  h: 0.16,
};

export const CRITICAL_OPS_MEDAL_LABEL_ROI: NormalizedRect = {
  x: 0.43,
  y: 0.275,
  w: 0.145,
  h: 0.045,
};

export const CRITICAL_OPS_ROUND_BANNER_ROI: NormalizedRect = {
  x: 0.25,
  y: 0.15,
  w: 0.50,
  h: 0.28,
};

export const CRITICAL_OPS_TOP_RIGHT_HP_ROI: NormalizedRect = {
  x: 0.78,
  y: 0.01,
  w: 0.21,
  h: 0.085,
};

export const CRITICAL_OPS_LEFT_ALIVE_PIPS: NormalizedPoint[] = [
  { x: 0.3726, y: 0.056 },
  { x: 0.3822, y: 0.056 },
  { x: 0.3918, y: 0.056 },
  { x: 0.4017, y: 0.056 },
  { x: 0.4114, y: 0.056 },
];

export const CRITICAL_OPS_RIGHT_ALIVE_PIPS: NormalizedPoint[] = [
  { x: 0.5886, y: 0.056 },
  { x: 0.5983, y: 0.056 },
  { x: 0.6082, y: 0.056 },
  { x: 0.6178, y: 0.056 },
  { x: 0.6274, y: 0.056 },
];

export const CRITICAL_OPS_PRESET: GamePreset = {
  id: 'critical-ops',
  name: 'Critical Ops',
  genre: 'Renewed HUD',
  hudSummary:
    'Specialized Critical Ops Renewed pipeline: 0.05ms Alive-Player Guard, 480p-safe Medal-Label OCR, Kill-Feed OCR fusion, Coalition/Breach Round-Win Banner OCR, and Defuse Alive-Pip 1vX Clutch Counter.',
  defaultPreRoll: 4.0,
  defaultPostRoll: 2.5,
  mergeWindowSec: 6.0,
  killFeedRoi: { ...CRITICAL_OPS_KILL_FEED_ROI },
  medalLabelRoi: { ...CRITICAL_OPS_MEDAL_LABEL_ROI },
  roundBannerRoi: { ...CRITICAL_OPS_ROUND_BANNER_ROI },
  bannerRoi: { ...CRITICAL_OPS_ROUND_BANNER_ROI },
  topRightHpRoi: { ...CRITICAL_OPS_TOP_RIGHT_HP_ROI },
  leftAlivePips: CRITICAL_OPS_LEFT_ALIVE_PIPS.map((p) => ({ ...p })),
  rightAlivePips: CRITICAL_OPS_RIGHT_ALIVE_PIPS.map((p) => ({ ...p })),
};

export const GAME_PRESETS: GamePreset[] = [CRITICAL_OPS_PRESET];
