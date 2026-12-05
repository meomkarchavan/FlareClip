import React, { useRef } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clock,
  Crop,
  Download,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  ScanSearch,
  ScanText,
  Tag,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  AlivePipsConfig,
  AlivePipsReading,
  AudioAnalysisResult,
  BannerFrameResult,
  BannerOcrConfig,
  FrameInspectDebugResult,
  LongVodScanSettings,
  MedalLabelFrameResult,
  MedalLabelOcrConfig,
  OcrFrameResult,
  OcrKillFeedConfig,
} from '../cv/types';
import { formatTimecode } from '../cv/visionEngine';

interface CvRuleInspectorProps {
  hasVideo: boolean;
  showHudGuides: boolean;
  onToggleHudGuides: () => void;
  onStartKillFeedCrop: () => void;
  onStartMedalLabelCrop: () => void;
  onStartBannerCrop: () => void;
  onExportCalibrationPack: () => void;
  onImportCalibrationPack: (file: File) => void;
  onResetPresetCalibration: () => void;
  isKillFeedCropActive: boolean;
  isMedalLabelCropActive: boolean;
  isBannerCropActive: boolean;
  // Layer 1A: Pass 1 Independent Medal-Label OCR
  medalLabelConfig: MedalLabelOcrConfig;
  onChangeMedalLabelConfig: (patch: Partial<MedalLabelOcrConfig>) => void;
  onTestMedalLabelFrame: () => void;
  medalLabelTesting: boolean;
  lastMedalLabelResult: MedalLabelFrameResult | null;
  // Layer 1B: Kill-Feed Username OCR
  ocrConfig: OcrKillFeedConfig;
  onChangeOcrConfig: (patch: Partial<OcrKillFeedConfig>) => void;
  onTestOcrFrame: () => void;
  ocrTesting: boolean;
  lastOcrResult: OcrFrameResult | null;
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
  // Layer 5: Web Audio Peaks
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

export const CvRuleInspector: React.FC<CvRuleInspectorProps> = ({
  hasVideo,
  showHudGuides,
  onToggleHudGuides,
  onStartKillFeedCrop,
  onStartMedalLabelCrop,
  onStartBannerCrop,
  onExportCalibrationPack,
  onImportCalibrationPack,
  onResetPresetCalibration,
  isKillFeedCropActive,
  isMedalLabelCropActive,
  isBannerCropActive,
  medalLabelConfig,
  onChangeMedalLabelConfig,
  onTestMedalLabelFrame,
  medalLabelTesting,
  lastMedalLabelResult,
  ocrConfig,
  onChangeOcrConfig,
  onTestOcrFrame,
  ocrTesting,
  lastOcrResult,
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
  const packImportInputRef = useRef<HTMLInputElement | null>(null);

  const nudgeAlivePips = (dx: number, dy: number) => {
    const clamp = (v: number) => Number(Math.max(0.01, Math.min(0.99, v)).toFixed(4));
    onChangeAlivePipsConfig({
      left: alivePipsConfig.left.map((p) => ({ x: clamp(p.x + dx), y: clamp(p.y + dy) })),
      right: alivePipsConfig.right.map((p) => ({ x: clamp(p.x + dx), y: clamp(p.y + dy) })),
    });
  };

  const effectiveEnd = Math.max(
    scanSettings.rangeStartSec + 1,
    Math.min(Math.max(1, durationSec), scanSettings.rangeEndSec || durationSec)
  );
  const rangeSpanSec = Math.max(1, effectiveEnd - scanSettings.rangeStartSec);
  const estimatedSamples = hasVideo
    ? Math.max(1, Math.ceil(rangeSpanSec / scanSettings.sampleIntervalSec))
    : 0;

  return (
    <div className="flex flex-col gap-4">
      {/* STATIC CRITICAL OPS HEADER */}
      <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
        <div>
          <div className="font-display text-sm font-semibold text-white">
            Critical Ops · Renewed HUD
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">
            480p-safe OCR · 0.05ms Alive Guard &amp; Defuse Pips
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleHudGuides}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showHudGuides
              ? 'border-[#FF5420]/50 bg-[#FF5420]/15 text-[#FF6B3D]'
              : 'border-white/[0.12] text-zinc-400 hover:text-white'
          }`}
        >
          {showHudGuides ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
          {showHudGuides ? 'HUD Guides' : 'Guides Off'}
        </button>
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
          disabled={!hasVideo || inspectingFrame}
          onClick={onInspectCurrentFrame}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#FF5420] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-40 cursor-pointer"
        >
          {inspectingFrame ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ScanSearch className="h-3.5 w-3.5" />
          )}
          {inspectingFrame ? 'Inspecting Paused Frame...' : 'Inspect Current Frame (All 5 Layers)'}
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
                        ({(frameDebugResult.medal.whiteRatio * 100).toFixed(1)}% · t
                        {frameDebugResult.medal.transitions ?? 0} ·{' '}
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
            Pause on any kill medal or round win bar and click above to inspect exact raw OCR
            output, gate pass/skip status, and Alive Pips count. Drag HUD guide boxes directly on
            the 16:9 canvas to align stretched PC or mobile layouts.
          </p>
        )}
      </div>

      {/* LAYER 1: PASS 1 INDEPENDENT MEDAL-LABEL OCR */}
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
            disabled={!hasVideo}
            onClick={onStartMedalLabelCrop}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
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
            disabled={!hasVideo || medalLabelTesting || !medalLabelConfig.enabled}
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
                {lastMedalLabelResult.skippedBySpectatorGuard ? (
                  <span className="font-semibold text-amber-400">Spectating / Menu (skipped)</span>
                ) : (
                  <>
                    White Gate:{' '}
                    <span
                      className={
                        lastMedalLabelResult.gatePassed ? 'text-emerald-400' : 'text-amber-400'
                      }
                    >
                      {(lastMedalLabelResult.whiteRatio * 100).toFixed(1)}% · t
                      {lastMedalLabelResult.transitions ?? 0} (
                      {lastMedalLabelResult.gatePassed ? 'PASS' : 'SKIP'})
                    </span>
                  </>
                )}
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

      {/* LAYER 2: KILL-FEED USERNAME OCR (PASS 1 FUSION) */}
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
              placeholder="e.g. YourIGN, ClanTag"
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
              disabled={!hasVideo}
              onClick={onStartKillFeedCrop}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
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
              disabled={!hasVideo || ocrTesting || !ocrConfig.enabled}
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

      {/* LAYER 3: CRITICAL OPS ROUND-END BANNER OCR */}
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
            disabled={!hasVideo}
            onClick={onStartBannerCrop}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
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
            disabled={!hasVideo || bannerTesting || !bannerConfig.enabled}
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

      {/* LAYER 4: 0.05MS DEFUSE ALIVE-PIP 1VX CLUTCH COUNTER */}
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
          1v2–1v5 is detected or a round hits 3K–5K, clip merge auto-expands up to 32s within the
          round.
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
            disabled={!hasVideo || !alivePipsConfig.enabled}
            onClick={onTestAlivePipsFrame}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            Test Pips Frame
          </button>

          <div
            className="flex items-center gap-1"
            title="Fine-nudge all 10 Alive Pips (or drag green box on video)"
          >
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
            {hasVideo ? `${estimatedSamples.toLocaleString()} pts` : 'No video'}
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
              <span>Skip empty / static frames (8–10× faster)</span>
            </label>
          </div>
        </div>

        <div className="space-y-2 border-t border-white/[0.06] pt-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">Scan Window</span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {hasVideo
                ? `${formatTimecode(scanSettings.rangeStartSec)} → ${formatTimecode(effectiveEnd)}`
                : 'Load recording'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!hasVideo}
              onClick={() =>
                onChangeScanSettings({
                  rangeStartSec: Number(
                    Math.min(currentTime, Math.max(0, effectiveEnd - 2)).toFixed(1)
                  ),
                })
              }
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-300 hover:border-white/25 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              Start = Playhead
            </button>
            <button
              type="button"
              disabled={!hasVideo}
              onClick={() =>
                onChangeScanSettings({
                  rangeEndSec: Number(
                    Math.max(currentTime, scanSettings.rangeStartSec + 2).toFixed(1)
                  ),
                })
              }
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-300 hover:border-white/25 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              End = Playhead
            </button>
            <button
              type="button"
              disabled={!hasVideo}
              onClick={() => onChangeScanSettings({ rangeStartSec: 0, rangeEndSec: durationSec })}
              className="rounded border border-white/[0.1] px-2 py-1 text-[10px] font-medium text-zinc-400 hover:text-white disabled:opacity-40 cursor-pointer"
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

      {/* LAYER 5: WEB AUDIO ACTION PEAKS (SLIDER HIDDEN UNLESS AUDIO-ONLY CLIPS CHECKED) */}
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
              ? 'Timeline waveform & visual clip boost ready'
              : hasVideo
              ? 'No audio track decoded'
              : 'Decodes audio locally on upload'}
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

        {createAudioOnlyClips && !audioSkippedLargeVod && (
          <div className="pt-1">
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

      {/* CLIP SLICING & HUD CALIBRATION BACKUP */}
      <div className="border-t border-white/[0.08] pt-4 space-y-3">
        <div className="text-xs font-semibold text-zinc-300">Clip Padding &amp; Merge Window</div>

        <div className="space-y-2.5">
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-zinc-400">Pre-Roll Before First Kill</span>
              <span className="font-mono text-zinc-200 tabular-nums">{preRollSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={10.0}
              step={0.5}
              value={preRollSec}
              onChange={(e) => onChangeClipSettings({ preRollSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-zinc-400">Post-Roll After Last Event</span>
              <span className="font-mono text-zinc-200 tabular-nums">{postRollSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={8.0}
              step={0.5}
              value={postRollSec}
              onChange={(e) => onChangeClipSettings({ postRollSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-zinc-400">Isolated 1K/2K Merge Window</span>
              <span className="font-mono text-zinc-200 tabular-nums">
                {mergeWindowSec.toFixed(1)}s
              </span>
            </div>
            <input
              type="range"
              min={2.0}
              max={12.0}
              step={0.5}
              value={mergeWindowSec}
              onChange={(e) => onChangeClipSettings({ mergeWindowSec: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>

        {/* HUD Calibration Pack Backup & Reset */}
        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={onExportCalibrationPack}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3 w-3" />
            Export HUD Pack
          </button>

          <button
            type="button"
            onClick={() => packImportInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-3 w-3" />
            Import
          </button>
          <input
            ref={packImportInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportCalibrationPack(f);
              e.target.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={onResetPresetCalibration}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 transition-colors hover:border-red-500/40 hover:text-red-300 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Reset ROIs
          </button>
        </div>
      </div>
    </div>
  );
};
