import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crop,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ScanSearch,
  ScanText,
  ShieldCheck,
  Tag,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  AlivePipsConfig,
  AlivePipsReading,
  AudioAnalysisResult,
  BannerFrameResult,
  BannerOcrConfig,
  CompiledTemplate,
  DetectionMethod,
  DetectorRule,
  EventCategory,
  FrameInspectDebugResult,
  FrameRuleEvaluation,
  LongVodScanSettings,
  MedalLabelFrameResult,
  MedalLabelOcrConfig,
  OcrFrameResult,
  OcrKillFeedConfig,
  PresetMedalAsset,
} from '../cv/types';
import { getBuiltinTemplate } from '../cv/templates';
import { formatTimecode, renderHsvMaskPreview } from '../cv/visionEngine';

interface CvRuleInspectorProps {
  presetName: string;
  medalAssets?: PresetMedalAsset[];
  showHudGuides: boolean;
  onToggleHudGuides: () => void;
  rules: DetectorRule[];
  selectedRuleId: string;
  onSelectRule: (id: string) => void;
  onUpdateRule: (id: string, patch: Partial<DetectorRule>) => void;
  onSelectMedalAsset: (ruleId: string, asset: PresetMedalAsset) => void;
  onStartCanvasCrop: (ruleId: string) => void;
  onStartKillFeedCrop: () => void;
  onStartMedalLabelCrop: () => void;
  onStartBannerCrop: () => void;
  onLoadReferenceScreenshot: (ruleId: string, file: File) => void;
  onUploadTemplateFile: (ruleId: string, file: File) => void;
  onCaptureTemplateFromFrame: (ruleId: string) => void;
  onVerifyCurrentFrame: (ruleId: string) => void;
  onExportCalibrationPack: () => void;
  onImportCalibrationPack: (file: File) => void;
  onResetPresetCalibration: () => void;
  isCropModeActive: boolean;
  isKillFeedCropActive: boolean;
  isMedalLabelCropActive: boolean;
  isBannerCropActive: boolean;
  customTemplates: Record<string, CompiledTemplate>;
  liveEvaluations: FrameRuleEvaluation[];
  getSourceFrameCanvas: () => HTMLCanvasElement | null;
  // Layer 1A: Kill-Feed OCR
  ocrConfig: OcrKillFeedConfig;
  onChangeOcrConfig: (patch: Partial<OcrKillFeedConfig>) => void;
  onTestOcrFrame: () => void;
  ocrTesting: boolean;
  lastOcrResult: OcrFrameResult | null;
  // Layer 1B: Kill-Anchored Medal-Label OCR
  medalLabelConfig: MedalLabelOcrConfig;
  onChangeMedalLabelConfig: (patch: Partial<MedalLabelOcrConfig>) => void;
  onTestMedalLabelFrame: () => void;
  medalLabelTesting: boolean;
  lastMedalLabelResult: MedalLabelFrameResult | null;
  // Layer 2: Round-End Banner OCR
  bannerConfig: BannerOcrConfig;
  onChangeBannerConfig: (patch: Partial<BannerOcrConfig>) => void;
  onTestBannerFrame: () => void;
  bannerTesting: boolean;
  lastBannerResult: BannerFrameResult | null;
  // Layer 3: Defuse Alive-Pip 1vX Clutch Counter
  alivePipsConfig: AlivePipsConfig;
  onChangeAlivePipsConfig: (patch: Partial<AlivePipsConfig>) => void;
  liveAliveReading: AlivePipsReading | null;
  onTestAlivePipsFrame: () => void;
  // Long-Stream (3-4hr+) VOD Scan Controls
  durationSec: number;
  currentTime: number;
  scanSettings: LongVodScanSettings;
  onChangeScanSettings: (patch: Partial<LongVodScanSettings>) => void;
  // 1-Click Inspect Current Frame Debug Runner
  onInspectCurrentFrame: () => void;
  inspectingFrame: boolean;
  frameDebugResult: FrameInspectDebugResult | null;
  // Layer 4: Web Audio Peaks
  audioEnabled: boolean;
  createAudioOnlyClips: boolean;
  onToggleCreateAudioOnlyClips: (val: boolean) => void;
  audioSensitivity: number;
  audioAnalysis: AudioAnalysisResult;
  audioPeakCount: number;
  audioSkippedLargeVod: boolean;
  onChangeAudioSettings: (patch: { enabled?: boolean; sensitivity?: number }) => void;
  // Clip slicing
  preRollSec: number;
  postRollSec: number;
  mergeWindowSec: number;
  onChangeClipSettings: (patch: {
    preRollSec?: number;
    postRollSec?: number;
    mergeWindowSec?: number;
  }) => void;
}

const CATEGORY_LABELS: Record<EventCategory, string> = {
  kill: 'Kill',
  headshot: 'Headshot',
  multi_kill: 'Multi-Kill',
  ace: '5K Ace',
  noscope: 'No-Scope',
  knife: 'Knife',
  wallbang: 'Wallbang',
  death: 'Death',
  victory: 'Victory',
  clutch: 'Clutch',
  round_win: 'Round Win',
  custom: 'Custom',
};

export const CvRuleInspector: React.FC<CvRuleInspectorProps> = ({
  presetName,
  medalAssets,
  showHudGuides,
  onToggleHudGuides,
  rules,
  selectedRuleId,
  onSelectRule,
  onUpdateRule,
  onSelectMedalAsset,
  onStartCanvasCrop,
  onStartKillFeedCrop,
  onStartMedalLabelCrop,
  onStartBannerCrop,
  onLoadReferenceScreenshot,
  onUploadTemplateFile,
  onCaptureTemplateFromFrame,
  onVerifyCurrentFrame,
  onExportCalibrationPack,
  onImportCalibrationPack,
  onResetPresetCalibration,
  isCropModeActive,
  isKillFeedCropActive,
  isMedalLabelCropActive,
  isBannerCropActive,
  customTemplates,
  liveEvaluations,
  getSourceFrameCanvas,
  ocrConfig,
  onChangeOcrConfig,
  onTestOcrFrame,
  ocrTesting,
  lastOcrResult,
  medalLabelConfig,
  onChangeMedalLabelConfig,
  onTestMedalLabelFrame,
  medalLabelTesting,
  lastMedalLabelResult,
  bannerConfig,
  onChangeBannerConfig,
  onTestBannerFrame,
  bannerTesting,
  lastBannerResult,
  alivePipsConfig,
  onChangeAlivePipsConfig,
  liveAliveReading,
  onTestAlivePipsFrame,
  durationSec,
  currentTime,
  scanSettings,
  onChangeScanSettings,
  onInspectCurrentFrame,
  inspectingFrame,
  frameDebugResult,
  audioEnabled,
  createAudioOnlyClips,
  onToggleCreateAudioOnlyClips,
  audioSensitivity,
  audioAnalysis,
  audioPeakCount,
  audioSkippedLargeVod,
  onChangeAudioSettings,
  preRollSec,
  postRollSec,
  mergeWindowSec,
  onChangeClipSettings,
}) => {
  const iconFileInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);
  const packImportInputRef = useRef<HTMLInputElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showAdvancedSliders, setShowAdvancedSliders] = useState(false);
  const enabledMedalCount = rules.filter((r) => r.enabled).length;
  const [showExperimentalMedals, setShowExperimentalMedals] = useState<boolean>(
    enabledMedalCount > 0
  );

  const nudgeAlivePips = (dx: number, dy: number) => {
    const clamp = (v: number) => Number(Math.max(0.01, Math.min(0.99, v)).toFixed(4));
    onChangeAlivePipsConfig({
      left: alivePipsConfig.left.map((p) => ({ x: clamp(p.x + dx), y: clamp(p.y + dy) })),
      right: alivePipsConfig.right.map((p) => ({ x: clamp(p.x + dx), y: clamp(p.y + dy) })),
    });
  };

  const activeRule = rules.find((r) => r.id === selectedRuleId) ?? rules[0];

  useEffect(() => {
    if (!activeRule || !maskCanvasRef.current || !showExperimentalMedals) return;
    const src = getSourceFrameCanvas();
    if (!src) return;
    renderHsvMaskPreview(src, activeRule.roi, activeRule.hsvRange, maskCanvasRef.current);
  }, [activeRule, liveEvaluations, getSourceFrameCanvas, showExperimentalMedals]);

  const activeTemplateUrl = activeRule
    ? customTemplates[activeRule.id]?.dataUrl ??
      activeRule.customTemplateDataUrl ??
      activeRule.assetImageUrl ??
      (activeRule.builtinTemplate ? getBuiltinTemplate(activeRule.builtinTemplate).dataUrl : '')
    : '';

  const activeEval = activeRule
    ? liveEvaluations.find((e) => e.ruleId === activeRule.id)
    : undefined;

  const recommendedThreshold =
    activeEval && activeEval.nccScore >= 0.45
      ? Number(Math.max(0.45, Math.min(0.92, activeEval.nccScore * 0.85)).toFixed(2))
      : null;

  const scoreLabel = activeRule?.method === 'edge_masked' ? 'Edge' : 'NCC';
  const effectiveEnd = Math.max(
    scanSettings.rangeStartSec + 1,
    Math.min(durationSec, scanSettings.rangeEndSec || durationSec)
  );
  const rangeSpanSec = Math.max(1, effectiveEnd - scanSettings.rangeStartSec);
  const estimatedSamples = Math.max(1, Math.ceil(rangeSpanSec / scanSettings.sampleIntervalSec));

  return (
    <div className="flex flex-col gap-4">
      {/* HUD GUIDES TOGGLE FOR STRETCHED / MOBILE ALIGNMENT */}
      <div className="rounded-lg border border-white/[0.1] bg-[#0D0D11] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-white">Show HUD Guides</div>
          <button
            type="button"
            onClick={onToggleHudGuides}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              showHudGuides
                ? 'border-[#FF5420]/50 bg-[#FF5420]/15 text-[#FF6B3D]'
                : 'border-white/[0.12] text-zinc-400 hover:text-white'
            }`}
          >
            {showHudGuides ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {showHudGuides ? 'Visible (Draggable)' : 'Hidden'}
          </button>
        </div>
        <p className="text-[11px] leading-relaxed text-zinc-400">
          Drag or resize the 4 boxes directly on the 16:9 canvas (Kill-Feed, Medal Label, Round
          Banner, Alive Pips) to fit stretched PC or mobile HUDs. Auto-saved locally.
        </p>
      </div>

      {/* 1-CLICK INSPECT CURRENT FRAME OCR DEBUGGER */}
      <div className="rounded-lg border border-white/[0.12] bg-[#0D0D11] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ScanSearch className="h-3.5 w-3.5 text-[#FF5420] shrink-0" />
            <span className="text-xs font-semibold text-white">Inspect Current Frame</span>
          </div>
          {frameDebugResult && (
            <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
              {formatTimecode(frameDebugResult.timestampSec)} · {frameDebugResult.totalDurationMs}ms
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={inspectingFrame}
          onClick={onInspectCurrentFrame}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#FF5420] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-50 cursor-pointer"
        >
          {inspectingFrame ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ScanSearch className="h-3.5 w-3.5" />
          )}
          {inspectingFrame ? 'Inspecting Paused Frame...' : 'Inspect Current Frame (All 4 Layers)'}
        </button>

        {frameDebugResult ? (
          <div className="space-y-1.5 rounded-md border border-white/[0.08] bg-[#09090B] p-2.5 font-mono text-[10px] leading-relaxed">
            <div className="flex items-start justify-between gap-2">
              <span className="text-zinc-400 shrink-0">Player HUD:</span>
              <span
                className={
                  frameDebugResult.playerAliveGuard.isAlive
                    ? 'text-emerald-400'
                    : 'font-semibold text-amber-400'
                }
              >
                {frameDebugResult.playerAliveGuard.isAlive
                  ? `Alive (${(frameDebugResult.playerAliveGuard.brightRatio * 100).toFixed(1)}%)`
                  : `Spectating / Menu (${(frameDebugResult.playerAliveGuard.brightRatio * 100).toFixed(1)}%)`}
              </span>
            </div>

            <div className="flex items-start justify-between gap-2">
              <span className="text-zinc-400 shrink-0">Medal:</span>
              <span className="text-right break-all">
                {frameDebugResult.medal.skippedBySpectatorGuard ? (
                  <span className="font-semibold text-amber-400">
                    Spectating / Menu (skipped)
                  </span>
                ) : (
                  <>
                    <span className="text-zinc-200">
                      &ldquo;{frameDebugResult.medal.rawText || '—'}&rdquo;
                    </span>{' '}
                    {frameDebugResult.medal.displayTag ? (
                      <span className="font-semibold text-[#FF7A52]">
                        -&gt; {frameDebugResult.medal.displayTag}
                      </span>
                    ) : (
                      <span className="text-zinc-500">
                        ({(frameDebugResult.medal.whiteRatio * 100).toFixed(1)}% ·{' '}
                        {frameDebugResult.medal.gatePassed ? 'PASS' : 'SKIP'})
                      </span>
                    )}
                  </>
                )}
              </span>
            </div>

            <div className="flex items-start justify-between gap-2">
              <span className="text-zinc-400 shrink-0">Banner:</span>
              <span className="text-right break-all">
                <span className="text-zinc-200">
                  &ldquo;{frameDebugResult.banner.rawText || '—'}&rdquo;
                </span>{' '}
                {frameDebugResult.banner.displayTag ? (
                  <span className="font-semibold text-emerald-400">
                    -&gt; {frameDebugResult.banner.displayTag}
                  </span>
                ) : (
                  <span className="text-zinc-500">
                    ({((frameDebugResult.banner.whiteRatio ?? 0) * 100).toFixed(1)}% · t
                    {frameDebugResult.banner.transitions ?? 0} ·{' '}
                    {frameDebugResult.banner.gatePassed ? 'PASS' : 'SKIP'})
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-start justify-between gap-2">
              <span className="text-zinc-400 shrink-0">Kill-Feed:</span>
              <span className="text-right text-sky-300 break-all">
                &ldquo;
                {frameDebugResult.killFeed.lines.map((l) => l.rawText).slice(0, 2).join(' / ') ||
                  '—'}
                &rdquo;
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-400 shrink-0">Alive Pips:</span>
              <span
                className={
                  frameDebugResult.alivePips.clutchContext
                    ? 'font-semibold text-[#FF7A52]'
                    : 'text-emerald-400'
                }
              >
                {frameDebugResult.alivePips.leftAlive}v{frameDebugResult.alivePips.rightAlive}
                {frameDebugResult.alivePips.clutchContext
                  ? ` (${frameDebugResult.alivePips.clutchContext} Clutch)`
                  : ''}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-[11px] leading-relaxed text-zinc-500">
            Pause on any kill medal or round win bar and click above to see exact raw OCR output,
            gate pass/skip status, and Alive Pips count.
          </p>
        )}
      </div>

      {/* LAYER 1A: PASS 1 INDEPENDENT MEDAL-LABEL OCR (NO USERNAME NEEDED) */}
      <div className="rounded-lg border border-[#FF5420]/30 bg-[#0D0D11] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="h-3.5 w-3.5 text-[#FF5420] shrink-0" />
            <span className="text-xs font-semibold text-white">1. Medal-Label OCR (Pass 1)</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={medalLabelConfig.enabled}
              onChange={(e) => onChangeMedalLabelConfig({ enabled: e.target.checked })}
              className="accent-[#FF5420]"
            />
            Active
          </label>
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-400">
          Runs in Pass 1 with 0.05ms Spectator Guard (skips dead/spectating/menu frames) &amp;
          480p-safe upscaling (≥96px). Reads KILL, HEADSHOT, WALLBANG, NO SCOPE, KNIFE, DOUBLE /
          TRIPLE / QUADRUPLE KILL, and ACE (ignores ASSIST).
        </p>

        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>Medal Label ROI</span>
          <span className="font-mono text-[10px] text-zinc-300 tabular-nums">
            x:{(medalLabelConfig.roi.x * 100).toFixed(1)}% y:
            {(medalLabelConfig.roi.y * 100).toFixed(1)}% ({(medalLabelConfig.roi.w * 100).toFixed(1)}
            %×{(medalLabelConfig.roi.h * 100).toFixed(1)}%)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onStartMedalLabelCrop}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              isMedalLabelCropActive
                ? 'bg-[#FF5420] text-white'
                : 'border border-[#FF5420]/40 bg-[#FF5420]/10 text-[#FF6B3D] hover:bg-[#FF5420]/20'
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            {isMedalLabelCropActive ? 'Drawing Box...' : 'Draw Label Box'}
          </button>

          <button
            type="button"
            disabled={medalLabelTesting || !medalLabelConfig.enabled}
            onClick={onTestMedalLabelFrame}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            {medalLabelTesting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Tag className="h-3.5 w-3.5" />
            )}
            {medalLabelTesting ? 'Reading...' : 'Test Medal Label'}
          </button>
        </div>

        {lastMedalLabelResult && (
          <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span>
                White Gate:{' '}
                <span className={lastMedalLabelResult.gatePassed ? 'text-emerald-400' : 'text-amber-400'}>
                  {(lastMedalLabelResult.whiteRatio * 100).toFixed(1)}% (
                  {lastMedalLabelResult.gatePassed ? 'PASS' : 'SKIP'})
                </span>
              </span>
              <span className="font-mono tabular-nums">{lastMedalLabelResult.durationMs} ms</span>
            </div>
            {lastMedalLabelResult.previewDataUrl && (
              <img
                src={lastMedalLabelResult.previewDataUrl}
                alt="Preprocessed medal label OCR preview"
                className="max-h-12 w-full rounded border border-white/[0.12] bg-white object-contain"
              />
            )}
            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="truncate text-zinc-300">
                {lastMedalLabelResult.rawText || 'No text read'}
              </span>
              <span
                className={`shrink-0 font-semibold ${
                  lastMedalLabelResult.displayTag ? 'text-[#FF6B3D]' : 'text-zinc-500'
                }`}
              >
                {lastMedalLabelResult.displayTag
                  ? `${lastMedalLabelResult.displayTag} (${Math.round(
                      lastMedalLabelResult.similarity * 100
                    )}%)`
                  : 'No match'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* LAYER 1B: KILL-FEED USERNAME OCR (PASS 1 PARALLEL + 2.5S FUSION) */}
      <div className="rounded-lg border border-sky-400/25 bg-[#0D0D11] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScanText className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span className="text-xs font-semibold text-white">2. Kill-Feed OCR (Pass 1 Fusion)</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={ocrConfig.enabled}
              onChange={(e) => onChangeOcrConfig({ enabled: e.target.checked })}
              className="accent-[#FF5420]"
            />
            Active
          </label>
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-400">
          Optional username matcher running in parallel. Fuses kills within 2.5s of Medal-Label OCR
          into one high-confidence hit and tracks Deaths when your name is on the right.
        </p>

        <div className="space-y-2">
          <div>
            <label htmlFor="ocr-player-name" className="block text-[11px] text-zinc-400 mb-1">
              In-Game Username (optional · comma-separated aliases)
            </label>
            <input
              id="ocr-player-name"
              type="text"
              value={ocrConfig.playerName}
              onChange={(e) => onChangeOcrConfig({ playerName: e.target.value })}
              placeholder="e.g. RiftCOPS, Rift"
              className="w-full rounded-md border border-white/[0.12] bg-[#09090B] px-2.5 py-1.5 text-xs text-white placeholder:text-zinc-600 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={ocrConfig.detectDeaths}
                onChange={(e) => onChangeOcrConfig({ detectDeaths: e.target.checked })}
                className="accent-[#FF5420]"
              />
              Detect Deaths (name on right)
            </label>
            <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
              {Math.round(ocrConfig.roi.w * 100)}%×{Math.round(ocrConfig.roi.h * 100)}%
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={onStartKillFeedCrop}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                isKillFeedCropActive
                  ? 'bg-sky-400 text-[#09090B]'
                  : 'border border-sky-400/40 bg-sky-400/10 text-sky-300 hover:bg-sky-400/20'
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
              {isKillFeedCropActive ? 'Drawing Box...' : 'Draw Kill-Feed Box'}
            </button>

            <button
              type="button"
              disabled={ocrTesting || !ocrConfig.enabled}
              onClick={onTestOcrFrame}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              {ocrTesting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ScanText className="h-3.5 w-3.5" />
              )}
              {ocrTesting ? 'Reading...' : 'Test OCR Frame'}
            </button>
          </div>
        </div>

        {lastOcrResult && (
          <div className="space-y-2 border-t border-white/[0.06] pt-2.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span>Preprocessed Kill-Feed View</span>
              <span className="font-mono tabular-nums">{lastOcrResult.durationMs} ms</span>
            </div>
            <img
              src={lastOcrResult.previewDataUrl}
              alt="Preprocessed kill feed OCR preview"
              className="max-h-14 w-full rounded border border-white/[0.12] bg-white object-contain"
            />
            {lastOcrResult.lines.length > 0 ? (
              <div className="space-y-1 font-mono text-[11px]">
                {lastOcrResult.lines.slice(0, 3).map((line, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 text-zinc-300"
                  >
                    <span className="truncate">{line.rawText}</span>
                    <span
                      className={`shrink-0 font-semibold ${
                        line.category === 'headshot'
                          ? 'text-amber-400'
                          : line.category === 'kill'
                          ? 'text-emerald-400'
                          : line.category === 'death'
                          ? 'text-red-400'
                          : 'text-zinc-500'
                      }`}
                    >
                      {line.category
                        ? `${line.category.toUpperCase()} (${Math.round(line.similarity * 100)}%)`
                        : 'No match'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-zinc-500">
                No readable text in box on this frame. Pause on a kill-feed row and retest.
              </div>
            )}
          </div>
        )}
      </div>

      {/* LAYER 2: CRITICAL OPS ROUND-END BANNER OCR */}
      <div className="rounded-lg border border-amber-400/25 bg-[#0D0D11] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScanText className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-white">3. Round-End Banner OCR</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={bannerConfig.enabled}
              onChange={(e) => onChangeBannerConfig({ enabled: e.target.checked })}
              className="accent-[#FF5420]"
            />
            Active
          </label>
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-400">
          480p-safe PSM 7 OCR (≥96px, lum&gt;175). Matches ONLY true win banners (THE BREACH WIN,
          COALITION WIN, VICTORY, MATCH WON) and ignores bomb/flip/timeout notices.
        </p>

        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>Round Banner ROI</span>
          <span className="font-mono text-[10px] text-zinc-300 tabular-nums">
            x:{(bannerConfig.roi.x * 100).toFixed(1)}% y:{(bannerConfig.roi.y * 100).toFixed(1)}% (
            {(bannerConfig.roi.w * 100).toFixed(1)}%×{(bannerConfig.roi.h * 100).toFixed(1)}%)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onStartBannerCrop}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              isBannerCropActive
                ? 'bg-amber-400 text-[#09090B]'
                : 'border border-amber-400/40 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20'
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            {isBannerCropActive ? 'Drawing Strip...' : 'Draw Banner Box'}
          </button>

          <button
            type="button"
            disabled={bannerTesting || !bannerConfig.enabled}
            onClick={onTestBannerFrame}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            {bannerTesting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ScanText className="h-3.5 w-3.5" />
            )}
            {bannerTesting ? 'Reading...' : 'Test Banner Frame'}
          </button>
        </div>

        {lastBannerResult && (
          <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span>
                White {((lastBannerResult.whiteRatio ?? 0) * 100).toFixed(1)}% · Trans{' '}
                {lastBannerResult.transitions ?? 0} (
                <span className={lastBannerResult.gatePassed ? 'text-emerald-400' : 'text-zinc-500'}>
                  {lastBannerResult.gatePassed ? 'PASS' : 'SKIP'}
                </span>
                )
              </span>
              <span className="font-mono tabular-nums">{lastBannerResult.durationMs} ms</span>
            </div>
            <img
              src={lastBannerResult.previewDataUrl}
              alt="Preprocessed banner OCR preview"
              className="max-h-12 w-full rounded border border-white/[0.12] bg-white object-contain"
            />
            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="truncate text-zinc-300">
                {lastBannerResult.rawText || 'No text read'}
              </span>
              <span
                className={`shrink-0 font-semibold ${
                  lastBannerResult.displayTag ? 'text-emerald-400' : 'text-zinc-500'
                }`}
              >
                {lastBannerResult.displayTag
                  ? `${lastBannerResult.displayTag} (${Math.round(
                      lastBannerResult.similarity * 100
                    )}%)`
                  : 'No match'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* LAYER 3: 0.05MS DEFUSE ALIVE-PIP 1VX CLUTCH COUNTER */}
      <div className="rounded-lg border border-emerald-500/25 bg-[#0D0D11] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="text-xs font-semibold text-white">4. Defuse 1vX Clutch Pips</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={alivePipsConfig.enabled}
              onChange={(e) => onChangeAlivePipsConfig({ enabled: e.target.checked })}
              className="accent-[#FF5420]"
            />
            Active
          </label>
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-400">
          Samples the 5+5 top scoreboard bars (HSV S&gt;0.30, V&gt;0.43) in 0.05ms per kill. When
          1v2–1v5 is detected, clip merge auto-expands to 26s until round end.
        </p>

        {/* Live 5v5 Pip Indicator */}
        <div className="flex items-center justify-between rounded-md border border-white/[0.06] bg-[#09090B] px-3 py-2">
          <div className="flex items-center gap-1">
            {(liveAliveReading?.leftStates ?? [false, false, false, false, false]).map(
              (alive, i) => (
                <div
                  key={`l-${i}`}
                  className={`h-3.5 w-2 rounded-[1px] ${
                    alive ? 'bg-sky-400' : 'bg-zinc-700/70'
                  }`}
                />
              )
            )}
          </div>

          <div className="font-mono text-[11px] font-semibold tabular-nums">
            {liveAliveReading?.clutchContext ? (
              <span className="text-[#FF6B3D]">CLUTCH {liveAliveReading.clutchContext}</span>
            ) : liveAliveReading ? (
              <span className="text-zinc-200">
                {liveAliveReading.leftAlive}v{liveAliveReading.rightAlive}
              </span>
            ) : (
              <span className="text-zinc-500">5v5</span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {(liveAliveReading?.rightStates ?? [false, false, false, false, false]).map(
              (alive, i) => (
                <div
                  key={`r-${i}`}
                  className={`h-3.5 w-2 rounded-[1px] ${
                    alive ? 'bg-orange-400' : 'bg-zinc-700/70'
                  }`}
                />
              )
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!alivePipsConfig.enabled}
            onClick={onTestAlivePipsFrame}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            Test Pips Frame
          </button>

          <div className="flex items-center gap-1" title="Fine-nudge all 10 Alive Pips (or drag green box on video)">
            <button
              type="button"
              onClick={() => nudgeAlivePips(-0.003, 0)}
              aria-label="Nudge pips left"
              className="rounded border border-white/[0.1] p-1 text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => nudgeAlivePips(0, -0.003)}
              aria-label="Nudge pips up"
              className="rounded border border-white/[0.1] p-1 text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => nudgeAlivePips(0, 0.003)}
              aria-label="Nudge pips down"
              className="rounded border border-white/[0.1] p-1 text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => nudgeAlivePips(0.003, 0)}
              aria-label="Nudge pips right"
              className="rounded border border-white/[0.1] p-1 text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* LONG-STREAM (3-4HR+ VOD) SCANNER CONTROLS */}
      <div className="rounded-lg border border-white/[0.08] bg-[#0D0D11] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 text-[#FF5420] shrink-0" />
            <span className="text-xs font-semibold text-white">Long-Stream Scanner (3–4h+ VOD)</span>
          </div>
          <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
            {estimatedSamples.toLocaleString()} pts
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="sample-step-select" className="block text-[11px] text-zinc-400 mb-1">
              Fixed Sample Step
            </label>
            <select
              id="sample-step-select"
              value={scanSettings.sampleIntervalSec}
              onChange={(e) =>
                onChangeScanSettings({ sampleIntervalSec: Number(e.target.value) })
              }
              className="w-full rounded-md border border-white/[0.1] bg-[#09090B] px-2 py-1.5 text-xs text-zinc-100 focus:border-[#FF5420] focus:outline-none"
            >
              <option value={1.2}>Every 1.2s (Critical Ops)</option>
              <option value={1.5}>Every 1.5s (Balanced)</option>
              <option value={2.5}>Every 2.5s (3–4h VOD)</option>
              <option value={3.5}>Every 3.5s (Ultra fast)</option>
            </select>
          </div>

          <div className="flex flex-col justify-end">
            <label className="inline-flex items-start gap-1.5 text-[11px] text-zinc-300 cursor-pointer pb-1">
              <input
                type="checkbox"
                checked={scanSettings.useChangeGate}
                onChange={(e) => onChangeScanSettings({ useChangeGate: e.target.checked })}
                className="mt-0.5 accent-[#FF5420]"
              />
              <span>Skip empty / static kill-feed (8–10× faster)</span>
            </label>
          </div>
        </div>

        {/* Custom Time Range Picker for Scanning Parts of a 4-Hour Stream */}
        <div className="space-y-2 border-t border-white/[0.06] pt-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">Scan Window</span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {formatTimecode(scanSettings.rangeStartSec)} → {formatTimecode(effectiveEnd)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onChangeScanSettings({
                  rangeStartSec: Number(Math.min(currentTime, Math.max(0, effectiveEnd - 2)).toFixed(1)),
                })
              }
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              Start = Playhead
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeScanSettings({
                  rangeEndSec: Number(Math.max(currentTime, scanSettings.rangeStartSec + 2).toFixed(1)),
                })
              }
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
            >
              End = Playhead
            </button>
            <button
              type="button"
              onClick={() => onChangeScanSettings({ rangeStartSec: 0, rangeEndSec: durationSec })}
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-400 hover:text-white cursor-pointer"
            >
              Full Video
            </button>
          </div>
          <p className="text-[10px] leading-relaxed text-zinc-500">
            Streams disk video via zero-copy seeking (~180 MB RAM even on 10 GB VODs). Clips appear
            live as they are found—you can Stop &amp; export anytime.
          </p>
        </div>
      </div>

      {/* LAYER 2: WEB AUDIO ACTION PEAKS */}
      <div className="rounded-lg border border-white/[0.08] bg-[#0D0D11] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-white">5. Audio Action Peaks</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={audioEnabled}
              onChange={(e) => onChangeAudioSettings({ enabled: e.target.checked })}
              className="accent-[#FF5420]"
            />
            Active
          </label>
        </div>

        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>
            {audioSkippedLargeVod
              ? 'Bypassed (>220 MB VOD) to save RAM'
              : audioAnalysis.hasAudio
              ? 'Audio energy & transient spikes ready'
              : 'No audio track decoded'}
          </span>
          <span className="font-mono text-zinc-200 tabular-nums">
            {audioEnabled && audioAnalysis.hasAudio ? `${audioPeakCount} peaks` : 'Off'}
          </span>
        </div>

        <label className="inline-flex items-start gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            disabled={!audioEnabled || audioSkippedLargeVod}
            checked={createAudioOnlyClips}
            onChange={(e) => onToggleCreateAudioOnlyClips(e.target.checked)}
            className="mt-0.5 accent-[#FF5420] disabled:opacity-40"
          />
          <span>
            Create Audio-Only Clips{' '}
            <span className="text-zinc-500">
              (Off = waveform + boost overlapping visual clips only)
            </span>
          </span>
        </label>

        {!audioSkippedLargeVod && (
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-zinc-400">Peak Threshold (lower = more fights)</span>
              <span className="font-mono text-zinc-200 tabular-nums">
                {audioSensitivity.toFixed(1)}σ
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.4}
              step={0.1}
              disabled={!audioEnabled}
              value={audioSensitivity}
              onChange={(e) => onChangeAudioSettings({ sensitivity: Number(e.target.value) })}
              className="studio-slider w-full disabled:opacity-40"
            />
          </div>
        )}
      </div>

      {/* LAYER 6: OPTIONAL / EXPERIMENTAL DIRECTIONAL-EDGE MEDALS (COLLAPSIBLE) */}
      <div className="border-t border-white/[0.08] pt-4 space-y-3">
        <button
          type="button"
          onClick={() => setShowExperimentalMedals((v) => !v)}
          className="flex w-full items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
            {showExperimentalMedals ? (
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
            )}
            6. {presetName} Medal CV Matchers (Optional)
          </div>
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {enabledMedalCount}/{rules.length} active
          </span>
        </button>

        {!showExperimentalMedals && (
          <p className="text-[11px] leading-relaxed text-zinc-500">
            Disabled by default so blank walls/sky can never trigger false headshots. Kill-Anchored
            Medal-Label OCR handles HEADSHOT, multi-kills, and ACE cleanly. Click above for manual
            shield-icon CV matching.
          </p>
        )}

        {showExperimentalMedals && (
          <div className="space-y-4">
            {/* Built-in Critical Ops Renewed Medal Gallery */}
            {medalAssets && medalAssets.length > 0 && activeRule && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0D0D11] p-3 space-y-2">
                <div className="text-[11px] font-medium text-zinc-200">
                  Renewed Medal Pack (click to assign to &ldquo;{activeRule.name}&rdquo;)
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {medalAssets.map((asset) => {
                    const isAssigned = activeRule.assetImageUrl === asset.imageUrl;
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => onSelectMedalAsset(activeRule.id, asset)}
                        title={`Assign ${asset.label} PNG to ${activeRule.name}`}
                        className={`flex flex-col items-center gap-1 rounded-md border p-1.5 transition-colors cursor-pointer ${
                          isAssigned
                            ? 'border-[#FF5420] bg-[#FF5420]/15'
                            : 'border-white/[0.08] bg-[#09090B] hover:border-white/25'
                        }`}
                      >
                        <img
                          src={asset.imageUrl}
                          alt={asset.label}
                          className="h-9 w-9 object-contain"
                        />
                        <span className="w-full truncate text-center text-[10px] text-zinc-300">
                          {asset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Icon Checklist */}
            <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0D0D11]">
              {rules.map((rule) => {
                const ev = liveEvaluations.find((e) => e.ruleId === rule.id);
                const isSelected = activeRule?.id === rule.id;
                const thumb =
                  customTemplates[rule.id]?.dataUrl ??
                  rule.customTemplateDataUrl ??
                  rule.assetImageUrl;
                return (
                  <div
                    key={rule.id}
                    onClick={() => onSelectRule(rule.id)}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onUpdateRule(rule.id, { enabled: e.target.checked })}
                        aria-label={`Enable ${rule.name}`}
                        className="h-3.5 w-3.5 accent-[#FF5420] cursor-pointer shrink-0"
                      />
                      {thumb && (
                        <img
                          src={thumb}
                          alt=""
                          className="h-6 w-6 rounded border border-white/[0.08] bg-[#09090B] object-contain shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-zinc-100">
                          {rule.name}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {CATEGORY_LABELS[rule.category]} ·{' '}
                          <span className={rule.enabled ? 'text-emerald-400' : 'text-zinc-500'}>
                            {rule.enabled ? 'Enabled' : 'Off'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono text-[11px] tabular-nums shrink-0">
                      <div style={{ color: ev?.triggered && rule.enabled ? rule.color : '#A1A1AA' }}>
                        {ev
                          ? `${rule.method === 'edge_masked' ? 'Edge' : 'NCC'} ${ev.nccScore.toFixed(2)}`
                          : '—'}
                      </div>
                      <div className="text-zinc-500">
                        {ev?.matchedScale
                          ? `@${ev.matchedScale.toFixed(2).replace(/0$/, '')}x`
                          : '1.0x'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Active Slot Calibration & Live Multi-Scale Verifier */}
            {activeRule && (
              <div className="space-y-4 border-t border-white/[0.08] pt-4">
                <div>
                  <div className="text-xs font-semibold text-white">{activeRule.name}</div>
                  <div className="text-[11px] text-zinc-500">{activeRule.description}</div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onStartCanvasCrop(activeRule.id)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isCropModeActive
                        ? 'bg-white text-[#09090B]'
                        : 'bg-[#FF5420] text-white hover:bg-[#FF6B3D]'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5" />
                    {isCropModeActive ? 'Cropping Canvas...' : 'Crop on Video'}
                  </button>

                  <button
                    type="button"
                    onClick={() => screenshotInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    From Screenshot
                  </button>
                </div>

                <input
                  ref={screenshotInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onLoadReferenceScreenshot(activeRule.id, file);
                      e.target.value = '';
                    }
                  }}
                />
                <input
                  ref={iconFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onUploadTemplateFile(activeRule.id, file);
                      e.target.value = '';
                    }
                  }}
                />

                <div className="grid grid-cols-2 gap-3 rounded-lg border border-white/[0.08] bg-[#0D0D11] p-3">
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                      Compiled Icon (3 Scales)
                    </div>
                    <div className="flex items-center gap-2.5">
                      <div className="h-14 w-14 overflow-hidden rounded-md border border-white/[0.12] bg-[#09090B] shrink-0">
                        {activeTemplateUrl ? (
                          <img
                            src={activeTemplateUrl}
                            alt={`${activeRule.name} template`}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[10px] text-zinc-500">
                            None
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => iconFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-200 hover:text-[#FF5420] cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="h-3 w-3 shrink-0" />
                          Upload PNG
                        </button>
                        <button
                          type="button"
                          onClick={() => onCaptureTemplateFromFrame(activeRule.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer whitespace-nowrap"
                        >
                          <Camera className="h-3 w-3 shrink-0" />
                          Grab ROI Box
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-400">
                      <span>Live HSV Mask</span>
                      <span className="font-mono tabular-nums text-zinc-300">
                        {activeEval ? `${Math.round(activeEval.hsvCoverage * 100)}%` : '0%'}
                      </span>
                    </div>
                    <canvas
                      ref={maskCanvasRef}
                      width={120}
                      height={56}
                      className="h-14 w-full rounded-md border border-white/[0.12] bg-[#09090B] object-cover"
                    />
                  </div>
                </div>

                {/* Live Multi-Scale Verifier */}
                <div className="rounded-lg border border-white/[0.08] bg-[#0D0D11] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#FF5420]" />
                      Live Multi-Scale Verifier
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeRule.multiScale !== false}
                        onChange={(e) =>
                          onUpdateRule(activeRule.id, { multiScale: e.target.checked })
                        }
                        className="accent-[#FF5420]"
                      />
                      3-Scale
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {(activeEval?.scaleScores && activeEval.scaleScores.length > 0
                      ? activeEval.scaleScores
                      : [
                          { scale: 0.85, score: 0 },
                          { scale: 1.0, score: activeEval?.nccScore ?? 0 },
                          { scale: 1.15, score: 0 },
                        ]
                    ).map((entry) => {
                      const isWinner =
                        activeEval &&
                        Math.abs(entry.scale - activeEval.matchedScale) < 0.01 &&
                        entry.score > 0;
                      const passes = entry.score >= activeRule.nccThreshold;
                      return (
                        <div key={entry.scale} className="flex items-center gap-2 text-[11px]">
                          <span className="w-10 font-mono text-zinc-400 tabular-nums shrink-0">
                            {entry.scale.toFixed(2).replace(/0$/, '')}×
                          </span>
                          <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                            <div
                              className="h-full rounded-full transition-all duration-150"
                              style={{
                                width: `${Math.round(entry.score * 100)}%`,
                                backgroundColor: passes
                                  ? '#22C55E'
                                  : isWinner
                                  ? '#FF5420'
                                  : '#52525B',
                              }}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                              style={{ left: `${Math.round(activeRule.nccThreshold * 100)}%` }}
                            />
                          </div>
                          <span
                            className={`w-10 text-right font-mono tabular-nums shrink-0 ${
                              passes ? 'text-emerald-400 font-semibold' : 'text-zinc-300'
                            }`}
                          >
                            {entry.score.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Pre-ZNCC Gate / Rejection Reason Readout */}
                  {activeEval && (
                    <div className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#09090B] px-2.5 py-1.5 text-[11px]">
                      <span className="text-zinc-400 shrink-0">Gate Status</span>
                      <span
                        className={`truncate font-mono ${
                          activeEval.triggered
                            ? 'text-emerald-400 font-semibold'
                            : activeEval.rejectionReason?.startsWith('Rejected:')
                            ? 'text-amber-400'
                            : 'text-zinc-300'
                        }`}
                      >
                        {activeEval.triggered
                          ? `Passed (${activeRule.ringColor ?? 'any'} ring · ${activeEval.nccScore.toFixed(2)})`
                          : activeEval.rejectionReason ?? 'Waiting for match'}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onVerifyCurrentFrame(activeRule.id)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verify Frame
                    </button>

                    <button
                      type="button"
                      disabled={recommendedThreshold === null}
                      onClick={() => {
                        if (recommendedThreshold !== null) {
                          onUpdateRule(activeRule.id, { nccThreshold: recommendedThreshold });
                        }
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#FF5420]/40 bg-[#FF5420]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#FF6B3D] transition-colors hover:bg-[#FF5420]/20 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {recommendedThreshold !== null
                        ? `Set Safe (${recommendedThreshold.toFixed(2)})`
                        : 'Set Safe Threshold'}
                    </button>
                  </div>
                </div>

                {/* Method & Threshold Controls */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Detection Method</label>
                    <select
                      value={activeRule.method}
                      onChange={(e) =>
                        onUpdateRule(activeRule.id, { method: e.target.value as DetectionMethod })
                      }
                      className="w-full rounded-md border border-white/[0.1] bg-[#0D0D11] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#FF5420] focus:outline-none"
                    >
                      <option value="edge_masked">Eroded Shield Sobel + Two-Zone Gate</option>
                      <option value="hybrid">Hybrid (Multi-Scale NCC + HSV)</option>
                      <option value="template_ncc">Template Only (Multi-Scale NCC)</option>
                      <option value="hsv_mask">HSV Color Mask Only</option>
                    </select>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <span className="text-zinc-400">{scoreLabel} Match Threshold</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        {activeRule.nccThreshold.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.35}
                      max={0.95}
                      step={0.01}
                      value={activeRule.nccThreshold}
                      onChange={(e) =>
                        onUpdateRule(activeRule.id, { nccThreshold: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowAdvancedSliders((v) => !v)}
                    className="text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showAdvancedSliders
                      ? 'Hide manual ROI & HSV sliders ↑'
                      : 'Fine-tune ROI coordinates & HSV range ↓'}
                  </button>

                  {showAdvancedSliders && (
                    <div className="space-y-3 rounded-lg border border-white/[0.06] bg-[#0D0D11] p-3">
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                        {(['x', 'y', 'w', 'h'] as const).map((axis) => (
                          <div key={axis}>
                            <div className="mb-0.5 flex justify-between text-[10px] text-zinc-400">
                              <span>ROI {axis.toUpperCase()}</span>
                              <span className="font-mono tabular-nums text-zinc-300">
                                {Math.round(activeRule.roi[axis] * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={axis === 'w' || axis === 'h' ? 0.02 : 0}
                              max={axis === 'w' || axis === 'h' ? 0.5 : 0.96}
                              step={0.005}
                              value={activeRule.roi[axis]}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                const nextRoi = { ...activeRule.roi, [axis]: val };
                                if (nextRoi.x + nextRoi.w > 1)
                                  nextRoi.w = Math.max(0.02, 1 - nextRoi.x);
                                if (nextRoi.y + nextRoi.h > 1)
                                  nextRoi.h = Math.max(0.02, 1 - nextRoi.y);
                                onUpdateRule(activeRule.id, { roi: nextRoi });
                              }}
                              className="studio-slider w-full"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Clip Slicing & Multi-Kill Clustering Parameters */}
      <div className="border-t border-white/[0.08] pt-4 space-y-3">
        <div className="text-xs font-semibold text-zinc-300">Clip Padding &amp; Clustering</div>
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
              <span>Pre-roll</span>
              <span className="font-mono tabular-nums text-zinc-200">{preRollSec}s</span>
            </div>
            <input
              type="range"
              min={1}
              max={15}
              step={0.5}
              value={preRollSec}
              onChange={(e) => onChangeClipSettings({ preRollSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
              <span>Post-roll</span>
              <span className="font-mono tabular-nums text-zinc-200">{postRollSec}s</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={0.5}
              value={postRollSec}
              onChange={(e) => onChangeClipSettings({ postRollSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
              <span>Merge</span>
              <span className="font-mono tabular-nums text-zinc-200">{mergeWindowSec}s</span>
            </div>
            <input
              type="range"
              min={2}
              max={15}
              step={0.5}
              value={mergeWindowSec}
              onChange={(e) => onChangeClipSettings({ mergeWindowSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>

      {/* Saved Calibration Backup & Reset Controls */}
      <div className="border-t border-white/[0.08] pt-4 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-300">Preset Calibration Storage</span>
          <span className="text-[11px] text-zinc-500">Auto-saved locally</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportCalibrationPack}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3 w-3" />
            Export Pack
          </button>
          <button
            type="button"
            onClick={() => packImportInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-3 w-3" />
            Import Pack
          </button>
          <button
            type="button"
            onClick={onResetPresetCalibration}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 hover:border-red-500/40 hover:text-red-400 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
        <input
          ref={packImportInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportCalibrationPack(file);
              e.target.value = '';
            }
          }}
        />
      </div>
    </div>
  );
};
