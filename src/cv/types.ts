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
  roundBannerRoi: NormalizedRect;
  bannerRoi: NormalizedRect; // Alias kept in sync with roundBannerRoi
  topRightHpRoi: NormalizedRect;
  leftAlivePips: NormalizedPoint[];
  rightAlivePips: NormalizedPoint[];
}

export type DetectionSource = 'ocr' | 'medal_ocr' | 'audio' | 'banner';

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
  tag?: string; // Structured pill tag e.g. "Headshot", "Wallbang", "3K Triple", "Coalition Win", "Death"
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
  displayTag: string | null; // e.g. "Headshot", "Wallbang", "3K Triple", "5K Ace", "No-Scope", "Knife", "Kill"
  streakCount?: number;
  similarity: number;
  whiteRatio: number;
  transitions?: number;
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
  victimName?: string;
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
  displayTag: string | null; // e.g. "Coalition Win", "Breach Win", "Victory"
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
  topRightHpRoi?: NormalizedRect;
  leftAlivePips?: NormalizedPoint[];
  rightAlivePips?: NormalizedPoint[];
}
