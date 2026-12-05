export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface HsvRange {
  hMin: number; // 0..360 (can be > hMax for red wrap-around)
  hMax: number; // 0..360
  sMin: number; // 0..100
  sMax: number; // 0..100
  vMin: number; // 0..100
  vMax: number; // 0..100
}

export type EventCategory =
  | 'kill'
  | 'headshot'
  | 'multi_kill'
  | 'ace'
  | 'noscope'
  | 'knife'
  | 'wallbang'
  | 'death'
  | 'victory'
  | 'clutch'
  | 'round_win'
  | 'custom';

export type DetectionMethod = 'edge_masked' | 'template_ncc' | 'hsv_mask' | 'hybrid';

export type MedalRingColor = 'gold' | 'red' | 'silver';

export type MedalLabelTag =
  | 'headshot'
  | 'noscope'
  | 'knife'
  | 'wallbang'
  | 'double'
  | 'triple'
  | 'quadruple'
  | 'ace'
  | 'kill';

export type BuiltinTemplateKey =
  | 'kill-skull'
  | 'headshot-crosshair'
  | 'death-skull'
  | 'victory-crown'
  | 'goal-flare';

export interface PresetMedalAsset {
  id: string;
  label: string;
  category: EventCategory;
  ringColor: MedalRingColor;
  imageUrl: string;
}

export interface DetectorRule {
  id: string;
  name: string;
  category: EventCategory;
  enabled: boolean;
  roi: NormalizedRect;
  method: DetectionMethod;
  hsvRange: HsvRange;
  hsvMinCoverage: number; // 0..1 fraction of pixels in ROI
  nccThreshold: number; // 0..1 edge/ZNCC threshold
  builtinTemplate?: BuiltinTemplateKey;
  assetImageUrl?: string; // Real PNG medal asset path (e.g. /assets/critical-ops/kill_skull.png)
  ringColor?: MedalRingColor; // Metallic outer ring family for two-zone color gate
  medalHeightRatio?: number; // Expected medal height / frame height (default 0.085)
  customTemplateDataUrl?: string;
  templateNormW?: number; // Normalized width (0..1) of cropped icon relative to full frame
  templateNormH?: number; // Normalized height (0..1) of cropped icon relative to full frame
  multiScale?: boolean; // Defaults to true (0.85x, 1.0x, 1.15x pyramid)
  calibrated?: boolean; // True once calibrated from real gameplay frame/PNG
  cooldownSec: number;
  color: string;
  description: string;
}

export interface GamePreset {
  id: string;
  name: string;
  genre: string;
  hudSummary: string;
  defaultPreRoll: number;
  defaultPostRoll: number;
  mergeWindowSec: number;
  killFeedRoi: NormalizedRect;
  medalLabelRoi: NormalizedRect;
  medalIconRoi: NormalizedRect;
  roundBannerRoi: NormalizedRect;
  bannerRoi: NormalizedRect; // Alias kept in sync with roundBannerRoi
  leftAlivePips: NormalizedPoint[];
  rightAlivePips: NormalizedPoint[];
  medalAssets?: PresetMedalAsset[];
  rules: DetectorRule[];
}

export interface TemplateScaleLevel {
  scale: number; // 0.85 | 1.0 | 1.15
  width: number;
  height: number;
  normalizedGray: Float32Array;
  norm: number;
  edgeVector: Float32Array;
  edgeNorm: number;
  gxVector: Float32Array;
  gyVector: Float32Array;
  gradNorm: number;
  mask: Uint8Array;
  interiorMask: Uint8Array;
  coreMask: Uint8Array;
  ringMask: Uint8Array;
}

export interface CompiledTemplate {
  key: string;
  width: number;
  height: number;
  normalizedGray: Float32Array;
  norm: number;
  scales: TemplateScaleLevel[];
  source: 'builtin' | 'calibrated';
  dataUrl: string;
}

export interface ScaleScoreEntry {
  scale: number;
  score: number;
}

export interface FrameRuleEvaluation {
  ruleId: string;
  ruleName: string;
  category: EventCategory;
  nccScore: number;
  matchedScale: number;
  scaleScores: ScaleScoreEntry[];
  hsvCoverage: number;
  triggered: boolean;
  rejectionReason?: string;
  roi: NormalizedRect;
  bestMatchBox?: NormalizedRect;
  color: string;
}

export type DetectionSource = 'ocr' | 'medal_ocr' | 'audio' | 'medal' | 'banner';

export type ClipSource = 'killfeed' | 'medal_ocr' | 'banner_ocr' | 'alive_pips' | 'audio';

export interface DetectedEvent {
  id: string;
  timestampSec: number;
  ruleId: string;
  ruleName: string;
  category: EventCategory;
  source: DetectionSource;
  fusedSources?: ClipSource[];
  nccScore: number;
  hsvCoverage: number;
  detailText?: string;
  tag?: string; // Structured pill tag e.g. "Headshot", "3K Triple", "Coalition Win", "Death"
  medalBadge?: string; // Set when Medal-Label OCR triggers or fuses with a kill
  medalTag?: MedalLabelTag;
  streakCount?: number; // 2, 3, 4, 5 when DOUBLE/TRIPLE/QUADRUPLE/ACE confirmed
  clutchContext?: string; // e.g., "1v2", "1v3", "1v4", "1v5" from Defuse Alive-Pip counter
  color: string;
}

export interface CandidateMoment {
  id: string;
  timestampSec: number;
  signals: DetectionSource[];
  primaryCategory: EventCategory;
  confidence: number;
  ocrText?: string;
  medalBadge?: string;
  clutchContext?: string;
  audioEnergy?: number;
  frameDataUrl?: string;
  verifiedBy?: 'local' | 'ai_vision';
}

export interface AudioPeakEvent {
  timestampSec: number;
  energy: number;
  transient: number;
}

export interface AudioAnalysisResult {
  hasAudio: boolean;
  durationSec: number;
  bucketSec: number;
  energyCurve: number[];
  meanEnergy: number;
  stdEnergy: number;
}

export interface OcrKillFeedConfig {
  enabled: boolean;
  playerName: string;
  roi: NormalizedRect;
  minSimilarity: number;
  detectDeaths: boolean;
  killAnchoredMedalCheck: boolean; // Pass 2 Kill-Anchored Medal-Label OCR over [t-1.2s, t+1.4s] at 0.35s steps
}

export interface MedalLabelOcrConfig {
  enabled: boolean;
  roi: NormalizedRect;
  minSimilarity: number;
}

export interface MedalLabelFrameResult {
  rawText: string;
  matchedLabel: string | null;
  category: EventCategory | null;
  tag: MedalLabelTag | null;
  displayTag: string | null; // e.g. "Headshot", "3K Triple", "5K Ace", "No-Scope", "Knife", "Wallbang", "Kill"
  streakCount?: number;
  similarity: number;
  whiteRatio: number;
  changeRatio?: number;
  gatePassed: boolean;
  skippedBySpectatorGuard?: boolean;
  topRightHudBrightRatio?: number;
  previewDataUrl: string;
  durationMs: number;
}

export interface OcrLineMatch {
  rawText: string;
  side: 'left' | 'right' | 'none';
  matchedAlias: string;
  similarity: number;
  category: EventCategory | null;
}

export interface OcrFrameResult {
  rawText: string;
  lines: OcrLineMatch[];
  previewDataUrl: string;
  durationMs: number;
}

export interface BannerOcrConfig {
  enabled: boolean;
  roi: NormalizedRect;
  minSimilarity: number;
}

export interface BannerFrameResult {
  rawText: string;
  matchedKeyword: string | null;
  displayTag: string | null; // e.g. "Coalition Win", "Breach Win", "Round Win", "Clutch"
  category: 'clutch' | 'round_win' | null;
  similarity: number;
  whiteRatio?: number;
  transitions?: number;
  changeRatio?: number;
  gatePassed?: boolean;
  previewDataUrl: string;
  durationMs: number;
}

export interface AlivePlayerHudGuardResult {
  isAlive: boolean;
  brightRatio: number;
}

export interface FrameInspectDebugResult {
  timestampSec: number;
  playerAliveGuard: AlivePlayerHudGuardResult;
  medal: MedalLabelFrameResult;
  banner: BannerFrameResult;
  killFeed: OcrFrameResult;
  alivePips: AlivePipsReading;
  totalDurationMs: number;
}

export interface AlivePipsConfig {
  enabled: boolean;
  left: NormalizedPoint[];
  right: NormalizedPoint[];
}

export interface AlivePipsReading {
  leftAlive: number;
  rightAlive: number;
  leftStates: boolean[];
  rightStates: boolean[];
  isDefuseActive: boolean;
  clutchContext?: string; // "1v2" | "1v3" | "1v4" | "1v5"
}

export interface LongVodScanSettings {
  sampleIntervalSec: number;
  useChangeGate: boolean;
  rangeStartSec: number;
  rangeEndSec: number;
}

export interface ScanTelemetry {
  framesChecked: number;
  totalFrames: number;
  ocrRuns: number;
  ocrSkippedByGate: number;
  bannerOcrRuns: number;
  medalRefinements: number;
  clutchEventsFound: number;
  etaSec: number;
  currentScanSec: number;
}

export type AspectPreset = '16:9' | '9:16-center' | '9:16-split';

export interface HighlightClip {
  id: string;
  title: string;
  gameId: string;
  gameName: string;
  startSec: number;
  endSec: number;
  events: DetectedEvent[];
  primaryCategory: EventCategory;
  caption: string;
  inMontage: boolean;
  aspectPreset: AspectPreset;
  peakNcc: number;
  peakHsv: number;
  signals: DetectionSource[];
  sources: ClipSource[];
  tags: string[];
  clutchContext?: string;
}

export interface ScriptedHudMoment {
  timeSec: number;
  durationSec: number;
  category: EventCategory;
  label: string;
  medalLabelText?: string; // e.g., "HEADSHOT", "DOUBLE KILL", "TRIPLE KILL", "ACE"
  leftAlive?: number;
  rightAlive?: number;
  weapon?: string;
  victim?: string;
}

export interface DemoReel {
  id: string;
  title: string;
  gameId: string;
  gameName: string;
  mapName: string;
  creator: string;
  durationSec: number;
  viewsLabel: string;
  highlightSummary: string;
  accentHue: number;
  sceneTheme: 'tactical-sandstone' | 'canyon-sunset' | 'neon-stadium' | 'urban-dusk' | 'moba-sanctum';
  moments: ScriptedHudMoment[];
}

export interface SavedRuleCalibration {
  ruleId: string;
  enabled: boolean;
  method: DetectionMethod;
  roi: NormalizedRect;
  hsvRange: HsvRange;
  hsvMinCoverage: number;
  nccThreshold: number;
  multiScale: boolean;
  calibrated: boolean;
  ringColor?: MedalRingColor;
  medalHeightRatio?: number;
  customTemplateDataUrl?: string;
  templateNormW?: number;
  templateNormH?: number;
}

export interface PresetCalibrationPack {
  version: 1;
  presetId: string;
  presetName: string;
  updatedAt: string;
  playerName?: string;
  killFeedRoi?: NormalizedRect;
  medalLabelRoi?: NormalizedRect;
  roundBannerRoi?: NormalizedRect;
  bannerRoi?: NormalizedRect;
  leftAlivePips?: NormalizedPoint[];
  rightAlivePips?: NormalizedPoint[];
  rules: SavedRuleCalibration[];
}
