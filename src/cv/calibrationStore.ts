import {
  DetectorRule,
  GamePreset,
  NormalizedPoint,
  NormalizedRect,
  PresetCalibrationPack,
  SavedRuleCalibration,
} from './types';

// Bumped to v3 so exact Critical Ops measured ROIs activate cleanly on load without stale v2 boxes
const STORAGE_KEY_PREFIX = 'flareclip_calibration_v3_';

export interface CalibrationHudExtras {
  playerName?: string;
  killFeedRoi?: NormalizedRect;
  medalLabelRoi?: NormalizedRect;
  roundBannerRoi?: NormalizedRect;
  bannerRoi?: NormalizedRect;
  leftAlivePips?: NormalizedPoint[];
  rightAlivePips?: NormalizedPoint[];
}

export function buildCalibrationPack(
  preset: GamePreset,
  rules: DetectorRule[],
  extras?: CalibrationHudExtras
): PresetCalibrationPack {
  const savedRules: SavedRuleCalibration[] = rules.map((r) => ({
    ruleId: r.id,
    enabled: r.enabled,
    method: r.method,
    roi: { ...r.roi },
    hsvRange: { ...r.hsvRange },
    hsvMinCoverage: r.hsvMinCoverage,
    nccThreshold: r.nccThreshold,
    multiScale: r.multiScale !== false,
    calibrated: Boolean(r.calibrated),
    ringColor: r.ringColor,
    medalHeightRatio: r.medalHeightRatio,
    customTemplateDataUrl: r.customTemplateDataUrl,
    templateNormW: r.templateNormW,
    templateNormH: r.templateNormH,
  }));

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
    leftAlivePips: extras?.leftAlivePips?.map((p) => ({ ...p })),
    rightAlivePips: extras?.rightAlivePips?.map((p) => ({ ...p })),
    rules: savedRules,
  };
}

export function savePresetCalibration(
  preset: GamePreset,
  rules: DetectorRule[],
  extras?: CalibrationHudExtras
): void {
  try {
    const pack = buildCalibrationPack(preset, rules, extras);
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
    if (parsed && parsed.version === 1 && Array.isArray(parsed.rules)) {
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

export function applyCalibrationPackToPreset(
  preset: GamePreset,
  pack: PresetCalibrationPack | null
): DetectorRule[] {
  const base = preset.rules.map((r) => ({
    ...r,
    roi: { ...r.roi },
    hsvRange: { ...r.hsvRange },
    multiScale: r.multiScale !== false,
    calibrated: false,
  }));

  if (!pack) return base;

  return base.map((rule) => {
    const saved = pack.rules.find((sr) => sr.ruleId === rule.id);
    if (!saved) return rule;
    return {
      ...rule,
      enabled: saved.enabled,
      method: saved.method,
      roi: { ...saved.roi },
      hsvRange: { ...saved.hsvRange },
      hsvMinCoverage: saved.hsvMinCoverage,
      nccThreshold: saved.nccThreshold,
      multiScale: saved.multiScale !== false,
      calibrated: Boolean(saved.calibrated),
      ringColor: saved.ringColor ?? rule.ringColor,
      medalHeightRatio: saved.medalHeightRatio ?? rule.medalHeightRatio,
      customTemplateDataUrl: saved.customTemplateDataUrl,
      templateNormW: saved.templateNormW,
      templateNormH: saved.templateNormH,
    };
  });
}

export function parseImportedCalibrationPack(
  jsonText: string,
  expectedPresetId: string
): { pack?: PresetCalibrationPack; error?: string } {
  try {
    const parsed = JSON.parse(jsonText) as PresetCalibrationPack;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.rules)) {
      return { error: 'Invalid calibration pack format. Expected a FlareClip v1 JSON pack.' };
    }
    if (parsed.presetId !== expectedPresetId) {
      return {
        error: `This pack belongs to "${parsed.presetName || parsed.presetId}". Switch HUD Preset first before importing.`,
      };
    }
    return { pack: parsed };
  } catch {
    return { error: 'Could not parse JSON calibration file.' };
  }
}
