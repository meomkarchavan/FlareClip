import {
  GamePreset,
  NormalizedPoint,
  NormalizedRect,
  PresetCalibrationPack,
} from './types';

// Versioned key storing Critical Ops HUD ROI coordinates + Username aliases locally
const STORAGE_KEY_PREFIX = 'flareclip_calibration_v3_';

export interface CalibrationHudExtras {
  playerName?: string;
  killFeedRoi?: NormalizedRect;
  medalLabelRoi?: NormalizedRect;
  roundBannerRoi?: NormalizedRect;
  bannerRoi?: NormalizedRect;
  topRightHpRoi?: NormalizedRect;
  leftAlivePips?: NormalizedPoint[];
  rightAlivePips?: NormalizedPoint[];
}

export function buildCalibrationPack(
  preset: GamePreset,
  extras?: CalibrationHudExtras
): PresetCalibrationPack {
  const roundBanner = extras?.roundBannerRoi ?? extras?.bannerRoi;

  return {
    version: 1,
    presetId: preset.id,
    presetName: preset.name,
    updatedAt: new Date().toISOString(),
    playerName: extras?.playerName,
    killFeedRoi: extras?.killFeedRoi ? { ...extras.killFeedRoi } : undefined,
    medalLabelRoi: extras?.medalLabelRoi ? { ...extras.medalLabelRoi } : undefined,
    roundBannerRoi: roundBanner ? { ...roundBanner } : undefined,
    bannerRoi: roundBanner ? { ...roundBanner } : undefined,
    topRightHpRoi: extras?.topRightHpRoi ? { ...extras.topRightHpRoi } : undefined,
    leftAlivePips: extras?.leftAlivePips?.map((p) => ({ ...p })),
    rightAlivePips: extras?.rightAlivePips?.map((p) => ({ ...p })),
  };
}

export function savePresetCalibration(
  preset: GamePreset,
  extras?: CalibrationHudExtras
): void {
  try {
    const pack = buildCalibrationPack(preset, extras);
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${preset.id}`, JSON.stringify(pack));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadPresetCalibration(presetId: string): PresetCalibrationPack | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${presetId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PresetCalibrationPack;
    if (parsed && parsed.version === 1 && parsed.presetId === presetId) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPresetCalibration(presetId: string): void {
  try {
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}${presetId}`);
  } catch {
    // Ignore
  }
}

export function parseImportedCalibrationPack(
  jsonText: string,
  expectedPresetId: string
): { pack?: PresetCalibrationPack; error?: string } {
  try {
    const parsed = JSON.parse(jsonText) as PresetCalibrationPack;
    if (!parsed || parsed.version !== 1 || typeof parsed.presetId !== 'string') {
      return { error: 'Invalid calibration pack format. Expected a FlareClip v1 JSON pack.' };
    }
    if (parsed.presetId !== expectedPresetId) {
      return {
        error: `This calibration pack belongs to "${parsed.presetName || parsed.presetId}". Expected Critical Ops.`,
      };
    }
    return { pack: parsed };
  } catch {
    return { error: 'Could not parse JSON calibration file.' };
  }
}
