import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Film,
  Layers,
  Monitor,
  Pause,
  Play,
  Plus,
  Repeat,
  ScanSearch,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEMO_REELS, GAME_PRESETS } from '../cv/presets';
import {
  AlivePipsConfig,
  AlivePipsReading,
  AspectPreset,
  AudioAnalysisResult,
  BannerFrameResult,
  BannerOcrConfig,
  CandidateMoment,
  ClipSource,
  CompiledTemplate,
  DetectedEvent,
  DetectionSource,
  DetectorRule,
  EventCategory,
  FrameInspectDebugResult,
  FrameRuleEvaluation,
  HighlightClip,
  LongVodScanSettings,
  MedalLabelFrameResult,
  MedalLabelOcrConfig,
  MedalLabelTag,
  NormalizedPoint,
  NormalizedRect,
  OcrFrameResult,
  OcrKillFeedConfig,
  PresetMedalAsset,
  ScanTelemetry,
} from '../cv/types';
import {
  compileTemplateFromCanvas,
  compileTemplateFromDataUrl,
  computeMedalBaseSize,
  computePaddedSearchRoi,
  DEFAULT_MEDAL_HEIGHT_RATIO,
  extractDominantHsvFromCanvas,
  WORKING_FRAME_HEIGHT,
} from '../cv/templates';
import {
  buildCandidateMoments,
  clusterEventsIntoClips,
  evaluateFrameCV,
  formatTimecode,
  inspectDefuseAlivePips,
  verifyMedalStationaryAtBox,
} from '../cv/visionEngine';
import {
  analyzeVideoAudioFile,
  buildDemoAudioResult,
  buildEmptyAudioResult,
  detectAudioPeaks,
} from '../cv/audioAnalyzer';
import {
  bannerKeywordToDisplayTag,
  inspectAlivePlayerHudGuard,
  inspectBannerActivity,
  inspectKillFeedActivity,
  inspectMedalLabelActivity,
  runBannerOcrOnFrame,
  runKillFeedOcrOnFrame,
  runMedalLabelOcrOnFrame,
} from '../cv/ocrEngine';
import {
  drawCvOverlay,
  drawStylizedFacecam,
  renderDemoGameplayFrame,
} from '../cv/demoGameplay';
import {
  applyCalibrationPackToPreset,
  buildCalibrationPack,
  clearPresetCalibration,
  loadPresetCalibration,
  parseImportedCalibrationPack,
  savePresetCalibration,
} from '../cv/calibrationStore';
import { CvRuleInspector } from './CvRuleInspector';
import { UsageGuideSection } from './UsageGuideSection';

type FacecamCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type RightPanelTab = 'clips' | 'rules' | 'montage';
type CropTarget =
  | { type: 'rule'; ruleId: string }
  | { type: 'killfeed' }
  | { type: 'medallabel' }
  | { type: 'banner' }
  | null;
type HudGuideKind = 'killfeed' | 'medallabel' | 'banner' | 'pips';

interface HudGuideDragState {
  kind: HudGuideKind;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  origRect?: NormalizedRect;
  origLeftPips?: NormalizedPoint[];
  origRightPips?: NormalizedPoint[];
}

const SIGNAL_LABELS: Record<DetectionSource, string> = {
  ocr: 'Kill-Feed',
  medal_ocr: 'Medal OCR',
  banner: 'Banner OCR',
  audio: 'Audio',
  medal: 'Medal CV',
};

const CLIP_SOURCE_LABELS: Record<ClipSource, string> = {
  medal_ocr: 'Medal OCR',
  killfeed: 'Kill-Feed',
  banner_ocr: 'Banner OCR',
  alive_pips: 'Alive Pips',
  audio: 'Audio',
};

function getTagBadgeClass(tag: string): string {
  if (tag === 'Headshot') {
    return 'border-amber-400/40 bg-amber-400/15 text-amber-300';
  }
  if (
    tag === '5K Ace' ||
    tag === '4K Quad' ||
    tag === '4K Round' ||
    tag === '3K Triple' ||
    tag === '3K Round' ||
    tag === '2K Double' ||
    tag === 'Clutch' ||
    /^1v\d+ Clutch$/i.test(tag)
  ) {
    return 'border-[#FF5420]/45 bg-[#FF5420]/15 text-[#FF7A52]';
  }
  if (
    tag === 'Coalition Win' ||
    tag === 'Breach Win' ||
    tag === 'Victory' ||
    tag === 'Round Win'
  ) {
    return 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300';
  }
  if (tag === 'No-Scope' || tag === 'Knife' || tag === 'Wallbang') {
    return 'border-fuchsia-400/40 bg-fuchsia-400/15 text-fuchsia-300';
  }
  if (tag === 'Kill') {
    return 'border-sky-400/40 bg-sky-400/15 text-sky-300';
  }
  if (tag === 'Death') {
    return 'border-red-500/40 bg-red-500/15 text-red-300';
  }
  return 'border-white/[0.12] bg-white/[0.06] text-zinc-300';
}

interface StudioViewProps {
  initialReelId?: string;
  initialPresetId?: string;
  autoTriggerUpload?: boolean;
  onConsumeAutoUpload: () => void;
  externalUploadRef: React.MutableRefObject<(() => void) | null>;
}

export const StudioView: React.FC<StudioViewProps> = ({
  initialReelId,
  initialPresetId,
  autoTriggerUpload,
  onConsumeAutoUpload,
  externalUploadRef,
}) => {
  const defaultReel =
    DEMO_REELS.find((r) => r.id === initialReelId) ?? DEMO_REELS[0];
  const defaultPreset =
    GAME_PRESETS.find((p) => p.id === (initialPresetId ?? defaultReel.gameId)) ??
    GAME_PRESETS[0];

  // Media Source State (either uploaded local video OR live procedural demo reel)
  const [sourceMode, setSourceMode] = useState<'demo' | 'upload'>('demo');
  const [selectedReelId, setSelectedReelId] = useState<string>(defaultReel.id);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState<string>('');
  const [durationSec, setDurationSec] = useState<number>(defaultReel.durationSec);

  // Reference Screenshot Overlay for Direct Calibration without replacing loaded video
  const [referenceImage, setReferenceImage] = useState<HTMLImageElement | null>(null);
  const [referenceImageName, setReferenceImageName] = useState<string>('');

  // Preset & 3-Layer Local Detector State
  const [presetId, setPresetId] = useState<string>(defaultPreset.id);
  const [rules, setRules] = useState<DetectorRule[]>(() =>
    applyCalibrationPackToPreset(defaultPreset, loadPresetCalibration(defaultPreset.id))
  );
  const [selectedRuleId, setSelectedRuleId] = useState<string>(defaultPreset.rules[0]?.id ?? '');
  const [customTemplates, setCustomTemplates] = useState<Record<string, CompiledTemplate>>({});
  const [preRollSec, setPreRollSec] = useState<number>(defaultPreset.defaultPreRoll);
  const [postRollSec, setPostRollSec] = useState<number>(defaultPreset.defaultPostRoll);
  const [mergeWindowSec, setMergeWindowSec] = useState<number>(defaultPreset.mergeWindowSec);

  // Layer 1A: Kill-Feed Username OCR State (+ Pass 2 Kill-Anchored Medal-Label OCR)
  const [ocrConfig, setOcrConfig] = useState<OcrKillFeedConfig>(() => {
    const saved = loadPresetCalibration(defaultPreset.id);
    return {
      enabled: true,
      playerName: saved?.playerName || defaultReel.creator,
      roi: saved?.killFeedRoi ? { ...saved.killFeedRoi } : { ...defaultPreset.killFeedRoi },
      minSimilarity: 0.72,
      detectDeaths: true,
      killAnchoredMedalCheck: true,
    };
  });
  const [ocrTesting, setOcrTesting] = useState<boolean>(false);
  const [lastOcrResult, setLastOcrResult] = useState<OcrFrameResult | null>(null);

  // Layer 1B: Pass 1 Independent Medal-Label OCR State (HEADSHOT / DOUBLE / TRIPLE / QUADRUPLE / ACE / KNIFE / NO SCOPE / KILL)
  const [medalLabelConfig, setMedalLabelConfig] = useState<MedalLabelOcrConfig>(() => {
    const saved = loadPresetCalibration(defaultPreset.id);
    return {
      enabled: true,
      roi: saved?.medalLabelRoi
        ? { ...saved.medalLabelRoi }
        : { ...defaultPreset.medalLabelRoi },
      minSimilarity: 0.72,
    };
  });
  const [medalLabelTesting, setMedalLabelTesting] = useState<boolean>(false);
  const [lastMedalLabelResult, setLastMedalLabelResult] = useState<MedalLabelFrameResult | null>(
    null
  );

  // Layer 2: Dedicated Round-End Banner OCR State (THE BREACH WIN / COALITION WIN / VICTORY)
  const [bannerConfig, setBannerConfig] = useState<BannerOcrConfig>(() => {
    const saved = loadPresetCalibration(defaultPreset.id);
    const savedBanner = saved?.roundBannerRoi ?? saved?.bannerRoi;
    return {
      enabled: true,
      roi: savedBanner ? { ...savedBanner } : { ...defaultPreset.roundBannerRoi },
      minSimilarity: 0.74,
    };
  });
  const [bannerTesting, setBannerTesting] = useState<boolean>(false);
  const [lastBannerResult, setLastBannerResult] = useState<BannerFrameResult | null>(null);

  // 1-Click Inspect Current Frame OCR Debug State
  const [inspectingFrame, setInspectingFrame] = useState<boolean>(false);
  const [frameDebugResult, setFrameDebugResult] = useState<FrameInspectDebugResult | null>(null);

  // Layer 3: 0.05ms Defuse Alive-Pip 1vX Clutch Counter State
  const [alivePipsConfig, setAlivePipsConfig] = useState<AlivePipsConfig>(() => {
    const saved = loadPresetCalibration(defaultPreset.id);
    return {
      enabled: true,
      left: saved?.leftAlivePips
        ? saved.leftAlivePips.map((p) => ({ ...p }))
        : defaultPreset.leftAlivePips.map((p) => ({ ...p })),
      right: saved?.rightAlivePips
        ? saved.rightAlivePips.map((p) => ({ ...p }))
        : defaultPreset.rightAlivePips.map((p) => ({ ...p })),
    };
  });
  const [liveAliveReading, setLiveAliveReading] = useState<AlivePipsReading | null>(null);

  // Layer 4: Web Audio Energy + Transient Peaks State
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [createAudioOnlyClips, setCreateAudioOnlyClips] = useState<boolean>(false);
  const [audioSensitivity, setAudioSensitivity] = useState<number>(1.2);
  const [audioAnalysis, setAudioAnalysis] = useState<AudioAnalysisResult>(() =>
    buildDemoAudioResult(defaultReel)
  );
  const [audioSkippedLargeVod, setAudioSkippedLargeVod] = useState<boolean>(false);

  // Long-Stream (3-4hr+ VOD) Scan Settings & Live Telemetry (default 1.2s for Critical Ops)
  const [scanSettings, setScanSettings] = useState<LongVodScanSettings>({
    sampleIntervalSec: 1.2,
    useChangeGate: true,
    rangeStartSec: 0,
    rangeEndSec: defaultReel.durationSec,
  });
  const [scanTelemetry, setScanTelemetry] = useState<ScanTelemetry | null>(null);

  // Interactive On-Canvas Drag-to-Crop & Direct Draggable HUD Guides State
  const [cropTarget, setCropTarget] = useState<CropTarget>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [hudGuideDrag, setHudGuideDrag] = useState<HudGuideDragState | null>(null);

  // Playback & Viewport State
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [showOverlay, setShowOverlay] = useState<boolean>(true);
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('16:9');
  const [facecamCorner, setFacecamCorner] = useState<FacecamCorner>('bottom-left');
  const [burnCaption, setBurnCaption] = useState<boolean>(true);
  const [loopSelectedClip, setLoopSelectedClip] = useState<boolean>(false);

  // Scan, Detections, Candidate Moments (Option-2 ready) & Clips State
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [detectedEvents, setDetectedEvents] = useState<DetectedEvent[]>([]);
  const [candidateMoments, setCandidateMoments] = useState<CandidateMoment[]>([]);
  const [clips, setClips] = useState<HighlightClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [clipFilter, setClipFilter] = useState<'all' | EventCategory>('all');
  const [rightTab, setRightTab] = useState<RightPanelTab>('clips');
  const [liveEvaluations, setLiveEvaluations] = useState<FrameRuleEvaluation[]>([]);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Export & Guide State
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

  // DOM & Canvas Refs
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef<number>(0);
  const lastRafRef = useRef<number | null>(null);
  const scanAbortRef = useRef<boolean>(false);

  const currentReel = useMemo(
    () => DEMO_REELS.find((r) => r.id === selectedReelId) ?? DEMO_REELS[0],
    [selectedReelId]
  );

  const currentPreset = useMemo(
    () => GAME_PRESETS.find((p) => p.id === presetId) ?? GAME_PRESETS[0],
    [presetId]
  );

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? null,
    [clips, selectedClipId]
  );

  const montageClips = useMemo(
    () => clips.filter((c) => c.inMontage),
    [clips]
  );

  const filteredClips = useMemo(() => {
    if (clipFilter === 'all') return clips;
    if (clipFilter === 'kill') {
      const killCats: EventCategory[] = [
        'kill',
        'headshot',
        'multi_kill',
        'ace',
        'noscope',
        'knife',
        'wallbang',
      ];
      return clips.filter((c) =>
        c.events.some((ev) => ev.source !== 'audio' && killCats.includes(ev.category))
      );
    }
    if (clipFilter === 'headshot') {
      return clips.filter((c) => c.tags.includes('Headshot'));
    }
    if (clipFilter === 'death') {
      return clips.filter((c) => c.tags.includes('Death'));
    }
    if (clipFilter === 'victory') {
      return clips.filter((c) =>
        c.tags.some(
          (t) =>
            t === 'Round Win' ||
            t === 'Coalition Win' ||
            t === 'Breach Win' ||
            t === 'Victory' ||
            t === 'Clutch' ||
            /^1v\d+ Clutch$/i.test(t)
        )
      );
    }
    return clips.filter(
      (c) =>
        c.primaryCategory === clipFilter ||
        c.events.some((ev) => ev.source !== 'audio' && ev.category === clipFilter)
    );
  }, [clips, clipFilter]);

  const cropTargetRule = useMemo(
    () =>
      cropTarget?.type === 'rule'
        ? rules.find((r) => r.id === cropTarget.ruleId) ?? null
        : null,
    [rules, cropTarget]
  );

  const audioPeakCount = useMemo(
    () =>
      audioEnabled
        ? detectAudioPeaks(audioAnalysis, { sensitivity: audioSensitivity }).length
        : 0,
    [audioAnalysis, audioEnabled, audioSensitivity]
  );

  // Downsample audio curve into ~72 clean vertical waveform bars for the Studio timeline
  const timelineWaveformBars = useMemo(() => {
    const curve = audioAnalysis.energyCurve;
    if (!audioAnalysis.hasAudio || curve.length === 0) return [];
    const barCount = Math.min(84, curve.length);
    const bars: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = Math.floor((i / barCount) * curve.length);
      const end = Math.max(start + 1, Math.floor(((i + 1) / barCount) * curve.length));
      let peak = 0;
      for (let j = start; j < end; j++) {
        if (curve[j] > peak) peak = curve[j];
      }
      bars.push(peak);
    }
    return bars;
  }, [audioAnalysis]);

  // Compile rule icons normalized to working frame height
  const hydrateCompiledTemplates = useCallback(async (targetRules: DetectorRule[]) => {
    const ruleEntries = await Promise.all(
      targetRules
        .filter((r) => Boolean(r.customTemplateDataUrl || r.assetImageUrl))
        .map(async (r) => {
          const url = r.customTemplateDataUrl ?? r.assetImageUrl!;
          const baseSize = computeMedalBaseSize(
            WORKING_FRAME_HEIGHT,
            r.medalHeightRatio ?? r.templateNormH ?? DEFAULT_MEDAL_HEIGHT_RATIO
          );
          try {
            const { compiled } = await compileTemplateFromDataUrl(r.id, url, baseSize);
            return [r.id, compiled] as const;
          } catch {
            return null;
          }
        })
    );
    const nextMap: Record<string, CompiledTemplate> = {};
    for (const pair of ruleEntries) {
      if (pair) nextMap[pair[0]] = pair[1];
    }
    setCustomTemplates(nextMap);
  }, []);

  // Hydrate saved + bundled templates on initial mount
  useEffect(() => {
    hydrateCompiledTemplates(rules);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wire navbar upload trigger
  useEffect(() => {
    externalUploadRef.current = () => uploadInputRef.current?.click();
    return () => {
      externalUploadRef.current = null;
    };
  }, [externalUploadRef]);

  useEffect(() => {
    if (autoTriggerUpload) {
      onConsumeAutoUpload();
      setTimeout(() => uploadInputRef.current?.click(), 80);
    }
  }, [autoTriggerUpload, onConsumeAutoUpload]);

  const ensureRawCanvas = useCallback(() => {
    if (!rawFrameCanvasRef.current) {
      rawFrameCanvasRef.current = document.createElement('canvas');
      rawFrameCanvasRef.current.width = 640;
      rawFrameCanvasRef.current.height = 360;
    }
    return rawFrameCanvasRef.current;
  }, []);

  const persistCurrentCalibration = useCallback(
    (
      nextRules: DetectorRule[],
      nextOcr?: OcrKillFeedConfig,
      nextBanner?: BannerOcrConfig,
      nextMedalLabel?: MedalLabelOcrConfig,
      nextAlivePips?: AlivePipsConfig
    ) => {
      const ocr = nextOcr ?? ocrConfig;
      const banner = nextBanner ?? bannerConfig;
      const medalLabel = nextMedalLabel ?? medalLabelConfig;
      const pips = nextAlivePips ?? alivePipsConfig;
      savePresetCalibration(currentPreset, nextRules, {
        playerName: ocr.playerName,
        killFeedRoi: ocr.roi,
        medalLabelRoi: medalLabel.roi,
        roundBannerRoi: banner.roi,
        bannerRoi: banner.roi,
        leftAlivePips: pips.left,
        rightAlivePips: pips.right,
      });
    },
    [currentPreset, ocrConfig, bannerConfig, medalLabelConfig, alivePipsConfig]
  );

  // Load a built-in game preset along with any saved local calibration
  const applyGamePreset = useCallback(
    (nextPresetId: string, fallbackDemoPlayer?: string) => {
      const preset = GAME_PRESETS.find((p) => p.id === nextPresetId);
      if (!preset) return;
      const savedPack = loadPresetCalibration(preset.id);
      const hydratedRules = applyCalibrationPackToPreset(preset, savedPack);
      const savedBanner = savedPack?.roundBannerRoi ?? savedPack?.bannerRoi;
      setPresetId(preset.id);
      setRules(hydratedRules);
      setSelectedRuleId(hydratedRules[0]?.id ?? '');
      setPreRollSec(preset.defaultPreRoll);
      setPostRollSec(preset.defaultPostRoll);
      setMergeWindowSec(preset.mergeWindowSec);
      setCropTarget(null);
      setLastOcrResult(null);
      setLastMedalLabelResult(null);
      setLastBannerResult(null);
      setOcrConfig((prev) => ({
        ...prev,
        playerName: fallbackDemoPlayer ?? savedPack?.playerName ?? prev.playerName,
        roi: savedPack?.killFeedRoi ? { ...savedPack.killFeedRoi } : { ...preset.killFeedRoi },
      }));
      setMedalLabelConfig((prev) => ({
        ...prev,
        roi: savedPack?.medalLabelRoi
          ? { ...savedPack.medalLabelRoi }
          : { ...preset.medalLabelRoi },
      }));
      setBannerConfig((prev) => ({
        ...prev,
        roi: savedBanner ? { ...savedBanner } : { ...preset.roundBannerRoi },
      }));
      setAlivePipsConfig((prev) => ({
        ...prev,
        left: savedPack?.leftAlivePips
          ? savedPack.leftAlivePips.map((p) => ({ ...p }))
          : preset.leftAlivePips.map((p) => ({ ...p })),
        right: savedPack?.rightAlivePips
          ? savedPack.rightAlivePips.map((p) => ({ ...p }))
          : preset.rightAlivePips.map((p) => ({ ...p })),
      }));
      hydrateCompiledTemplates(hydratedRules);
    },
    [hydrateCompiledTemplates]
  );

  const handleSelectDemoReel = useCallback(
    (reelId: string) => {
      const reel = DEMO_REELS.find((r) => r.id === reelId);
      if (!reel) return;
      scanAbortRef.current = true;
      setReferenceImage(null);
      setReferenceImageName('');
      setCropTarget(null);
      setSourceMode('demo');
      setSelectedReelId(reel.id);
      setDurationSec(reel.durationSec);
      setAudioSkippedLargeVod(false);
      setAudioAnalysis(buildDemoAudioResult(reel));
      setScanSettings((prev) => ({
        ...prev,
        rangeStartSec: 0,
        rangeEndSec: reel.durationSec,
      }));
      timeRef.current = 0;
      setCurrentTime(0);
      setLoopSelectedClip(false);
      applyGamePreset(reel.gameId, reel.creator);
    },
    [applyGamePreset]
  );

  const handleVideoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedVideoUrl) URL.revokeObjectURL(uploadedVideoUrl);
    const url = URL.createObjectURL(file);
    scanAbortRef.current = true;
    setReferenceImage(null);
    setReferenceImageName('');
    setCropTarget(null);
    setLastOcrResult(null);
    setScanTelemetry(null);
    setUploadedVideoUrl(url);
    setUploadedVideoName(file.name);
    setSourceMode('upload');
    setDetectedEvents([]);
    setCandidateMoments([]);
    setClips([]);
    setSelectedClipId(null);
    setLoopSelectedClip(false);
    setIsPlaying(true);
    setAudioAnalysis(buildEmptyAudioResult(30));

    const isLargeVod = file.size > 220 * 1024 * 1024;
    setAudioSkippedLargeVod(isLargeVod);

    if (isLargeVod) {
      const sizeGb = (file.size / (1024 * 1024 * 1024)).toFixed(2);
      setStatusMessage(
        `Loaded ${file.name} (${sizeGb} GB VOD). Streaming directly from disk (~180 MB RAM) — enter your In-Game Username in Detector and click Scan Video.`
      );
    } else {
      setStatusMessage(
        `Loaded ${file.name}. Decoding audio locally... Enter your In-Game Username in Detector → Kill-Feed OCR, then click Scan Video.`
      );
      analyzeVideoAudioFile(file, 30).then((res) => {
        setAudioAnalysis(res);
        if (res.hasAudio) {
          const peaks = detectAudioPeaks(res, { sensitivity: audioSensitivity });
          setStatusMessage(
            `Loaded ${file.name} · Decoded audio (${peaks.length} action peaks). Enter your username in Detector and click Scan Video.`
          );
        } else {
          setStatusMessage(
            `Loaded ${file.name}. Set your username & Kill-Feed box in Detector, then click Scan Video.`
          );
        }
      });
    }

    e.target.value = '';
  };

  // Composite either 16:9 or 9:16 onto target canvas
  const renderCompositeFrame = useCallback(
    (
      outCtx: CanvasRenderingContext2D,
      outW: number,
      outH: number,
      rawCanvas: HTMLCanvasElement,
      t: number,
      evals: FrameRuleEvaluation[],
      mode: AspectPreset,
      overlayEnabled: boolean,
      captionText: string
    ) => {
      outCtx.fillStyle = '#09090B';
      outCtx.fillRect(0, 0, outW, outH);

      if (mode === '16:9' || cropTarget !== null || referenceImage !== null) {
        outCtx.drawImage(rawCanvas, 0, 0, outW, outH);
        if (overlayEnabled && cropTarget === null) {
          drawCvOverlay(outCtx, outW, outH, evals, {
            killFeedRoi: ocrConfig.enabled ? ocrConfig.roi : undefined,
            medalLabelRoi: medalLabelConfig.enabled ? medalLabelConfig.roi : undefined,
            roundBannerRoi: bannerConfig.enabled ? bannerConfig.roi : undefined,
            leftAlivePips: alivePipsConfig.enabled ? alivePipsConfig.left : undefined,
            rightAlivePips: alivePipsConfig.enabled ? alivePipsConfig.right : undefined,
            aliveReading: liveAliveReading,
          });
        }
        if (burnCaption && captionText && cropTarget === null && referenceImage === null) {
          const boxH = Math.round(outH * 0.11);
          const boxY = outH - boxH - 16;
          outCtx.fillStyle = 'rgba(9, 9, 11, 0.78)';
          outCtx.fillRect(outW * 0.18, boxY, outW * 0.64, boxH);
          outCtx.fillStyle = '#FAFAFA';
          outCtx.font = `700 ${Math.round(outH * 0.048)}px "Bricolage Grotesque", sans-serif`;
          outCtx.textAlign = 'center';
          outCtx.fillText(captionText, outW * 0.5, boxY + boxH * 0.68);
          outCtx.textAlign = 'start';
        }
        return;
      }

      const isNativeVertical = outH > outW;
      const vH = outH;
      const vW = isNativeVertical ? outW : Math.round((vH * 9) / 16);
      const vx = isNativeVertical ? 0 : Math.round((outW - vW) / 2);

      if (!isNativeVertical) {
        outCtx.save();
        outCtx.globalAlpha = 0.18;
        outCtx.drawImage(rawCanvas, 0, 0, outW, outH);
        outCtx.restore();
      }

      if (mode === '9:16-center') {
        const cropW = rawCanvas.height * (vW / vH);
        const cropX = Math.max(0, (rawCanvas.width - cropW) / 2);
        outCtx.drawImage(rawCanvas, cropX, 0, cropW, rawCanvas.height, vx, 0, vW, vH);
      } else {
        const camH = Math.round(vH * 0.35);
        const gameH = vH - camH;

        if (sourceMode === 'upload') {
          const cw = rawCanvas.width * 0.28;
          const ch = rawCanvas.height * 0.32;
          const cx = facecamCorner.includes('right') ? rawCanvas.width - cw : 0;
          const cy = facecamCorner.includes('bottom') ? rawCanvas.height - ch : 0;
          outCtx.drawImage(rawCanvas, cx, cy, cw, ch, vx, 0, vW, camH);
        } else {
          const isHyped = evals.some((e) => e.triggered);
          drawStylizedFacecam(outCtx, vx, 0, vW, camH, t, isHyped, currentReel.creator);
        }

        const cropW = rawCanvas.height * (vW / gameH);
        const cropX = Math.max(0, (rawCanvas.width - cropW) / 2);
        outCtx.drawImage(rawCanvas, cropX, 0, cropW, rawCanvas.height, vx, camH, vW, gameH);

        outCtx.fillStyle = '#FF5420';
        outCtx.fillRect(vx, camH - 1, vW, 2);
      }

      if (burnCaption && captionText) {
        const capY = mode === '9:16-split' ? Math.round(vH * 0.35) - 14 : Math.round(vH * 0.78);
        const capH = 28;
        outCtx.fillStyle = 'rgba(9, 9, 11, 0.88)';
        outCtx.fillRect(vx + 10, capY, vW - 20, capH);
        outCtx.fillStyle = '#FAFAFA';
        outCtx.font = `700 ${Math.max(11, Math.round(vW * 0.062))}px "Bricolage Grotesque", sans-serif`;
        outCtx.textAlign = 'center';
        outCtx.fillText(captionText.slice(0, 32), vx + vW / 2, capY + 18);
        outCtx.textAlign = 'start';
      }

      if (!isNativeVertical) {
        outCtx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        outCtx.lineWidth = 1.5;
        outCtx.strokeRect(vx, 0, vW, vH);
      }
    },
    [
      alivePipsConfig.enabled,
      alivePipsConfig.left,
      alivePipsConfig.right,
      bannerConfig.enabled,
      bannerConfig.roi,
      burnCaption,
      cropTarget,
      currentReel.creator,
      facecamCorner,
      liveAliveReading,
      medalLabelConfig.enabled,
      medalLabelConfig.roi,
      ocrConfig.enabled,
      ocrConfig.roi,
      referenceImage,
      sourceMode,
    ]
  );

  // Get best full-resolution source for OCR / cropping
  const getHighResFrameSource = useCallback(():
    | HTMLImageElement
    | HTMLVideoElement
    | HTMLCanvasElement
    | null => {
    if (referenceImage) return referenceImage;
    if (sourceMode === 'upload' && videoRef.current && videoRef.current.videoWidth > 0) {
      return videoRef.current;
    }
    return rawFrameCanvasRef.current;
  }, [referenceImage, sourceMode]);

  // Live single-frame Kill-Feed OCR tester
  const handleTestOcrFrame = async () => {
    const src = getHighResFrameSource();
    if (!src) return;
    setOcrTesting(true);
    setStatusMessage('Running local Tesseract.js OCR on Kill-Feed box...');
    try {
      const result = await runKillFeedOcrOnFrame(
        src,
        ocrConfig.roi,
        ocrConfig.playerName,
        ocrConfig.minSimilarity,
        ocrConfig.detectDeaths
      );
      setLastOcrResult(result);
      const hit = result.lines.find((l) => l.category !== null);
      if (hit) {
        setStatusMessage(
          `OCR matched ${hit.category?.toUpperCase()} (${Math.round(hit.similarity * 100)}%) in ${result.durationMs}ms: "${hit.rawText}"`
        );
      } else if (result.lines.length > 0) {
        setStatusMessage(
          `OCR read "${result.lines[0].rawText}" (${result.durationMs}ms) — no match for "${ocrConfig.playerName}".`
        );
      } else {
        setStatusMessage(
          `OCR completed in ${result.durationMs}ms — no readable text inside the Kill-Feed box on this frame.`
        );
      }
    } catch {
      setStatusMessage('Local OCR failed to read this frame. Try drawing a tighter Kill-Feed box.');
    } finally {
      setOcrTesting(false);
    }
  };

  // Live single-frame Medal-Label OCR tester (respects 0.05ms Spectator Guard)
  const handleTestMedalLabelFrame = async () => {
    const src = getHighResFrameSource();
    if (!src) return;
    setMedalLabelTesting(true);
    setStatusMessage('Checking Alive-Player Guard & running 480p-safe Medal-Label OCR...');
    try {
      const aliveGuard = inspectAlivePlayerHudGuard(src);
      const result = await runMedalLabelOcrOnFrame(
        src,
        medalLabelConfig.roi,
        medalLabelConfig.minSimilarity,
        true,
        undefined,
        true,
        aliveGuard
      );
      setLastMedalLabelResult(result);
      if (result.skippedBySpectatorGuard) {
        setStatusMessage(
          `Medal OCR: Spectating / Menu (skipped) — top-right HUD bright ${(
            aliveGuard.brightRatio * 100
          ).toFixed(2)}% < 1.5%.`
        );
      } else {
        const whitePct = (result.whiteRatio * 100).toFixed(1);
        if (result.displayTag) {
          setStatusMessage(
            `Medal Label matched "${result.matchedLabel}" -> ${result.displayTag} (${Math.round(
              result.similarity * 100
            )}% · white ${whitePct}%) in ${result.durationMs}ms.`
          );
        } else {
          setStatusMessage(
            `Medal Label OCR read "${result.rawText || 'empty'}" (white ${whitePct}%, gate ${
              result.gatePassed ? 'PASS' : 'SKIP'
            }) in ${result.durationMs}ms.`
          );
        }
      }
    } catch {
      setStatusMessage('Medal-Label OCR failed on this frame. Adjust the orange Medal Label box.');
    } finally {
      setMedalLabelTesting(false);
    }
  };

  // Live single-frame Defuse Alive-Pips inspector (0.05ms HSV check)
  const handleTestAlivePipsFrame = () => {
    const src = getHighResFrameSource();
    if (!src) return;
    const reading = inspectDefuseAlivePips(src, alivePipsConfig.left, alivePipsConfig.right);
    setLiveAliveReading(reading);
    if (reading.clutchContext) {
      setStatusMessage(
        `Defuse Alive Pips: ${reading.leftAlive}v${reading.rightAlive} — CLUTCH ${reading.clutchContext} active (merge window auto-expanded to 26s).`
      );
    } else if (reading.isDefuseActive) {
      setStatusMessage(
        `Defuse Alive Pips: ${reading.leftAlive}v${reading.rightAlive} alive (standard Defuse state).`
      );
    } else {
      setStatusMessage(
        `Alive Pips read ${reading.leftAlive}v${reading.rightAlive} (TDM or non-Defuse frame). Drag the green Alive Pips guide on the video if shifted.`
      );
    }
  };

  // Live single-frame Round-End Banner OCR tester
  const handleTestBannerFrame = async () => {
    const src = getHighResFrameSource();
    if (!src) return;
    setBannerTesting(true);
    setStatusMessage('Running Round-End Banner OCR on roundBannerRoi...');
    try {
      const result = await runBannerOcrOnFrame(
        src,
        bannerConfig.roi,
        bannerConfig.minSimilarity
      );
      setLastBannerResult(result);
      const whitePct = ((result.whiteRatio ?? 0) * 100).toFixed(1);
      if (result.matchedKeyword && result.category) {
        setStatusMessage(
          `Round Banner matched "${result.matchedKeyword}" → ${
            result.displayTag ?? 'Round Win'
          } (${Math.round(result.similarity * 100)}% · white ${whitePct}% · trans ${
            result.transitions ?? 0
          }) in ${result.durationMs}ms.`
        );
      } else {
        setStatusMessage(
          `Banner OCR read "${(result.rawText || 'empty').slice(0, 48)}" (white ${whitePct}%, trans ${
            result.transitions ?? 0
          }, gate ${result.gatePassed ? 'PASS' : 'SKIP'}) in ${result.durationMs}ms.`
        );
      }
    } catch {
      setStatusMessage('Round Banner OCR failed on this frame. Try adjusting the amber Banner box.');
    } finally {
      setBannerTesting(false);
    }
  };

  // 1-Click "Inspect Current Frame" OCR Debug Runner (Alive Guard + Medal + Banner + Kill-Feed + Alive Pips)
  const handleInspectCurrentFrame = async () => {
    const src = getHighResFrameSource();
    if (!src) return;
    setIsPlaying(false);
    setInspectingFrame(true);
    setStatusMessage(
      'Inspecting paused frame (Spectator Guard + Medal OCR + Banner OCR + Kill-Feed OCR + Alive Pips)...'
    );
    const t0 = performance.now();
    try {
      const playerAliveGuard = inspectAlivePlayerHudGuard(src);
      const alivePips = inspectDefuseAlivePips(src, alivePipsConfig.left, alivePipsConfig.right);
      setLiveAliveReading(alivePips);

      const medal = await runMedalLabelOcrOnFrame(
        src,
        medalLabelConfig.roi,
        medalLabelConfig.minSimilarity,
        true,
        undefined,
        true,
        playerAliveGuard
      );
      setLastMedalLabelResult(medal);

      const banner = await runBannerOcrOnFrame(
        src,
        bannerConfig.roi,
        bannerConfig.minSimilarity
      );
      setLastBannerResult(banner);

      const killFeed = await runKillFeedOcrOnFrame(
        src,
        ocrConfig.roi,
        ocrConfig.playerName,
        ocrConfig.minSimilarity,
        ocrConfig.detectDeaths
      );
      setLastOcrResult(killFeed);

      const totalDurationMs = Math.round(performance.now() - t0);
      setFrameDebugResult({
        timestampSec: Number(timeRef.current.toFixed(2)),
        playerAliveGuard,
        medal,
        banner,
        killFeed,
        alivePips,
        totalDurationMs,
      });

      const medalSummary = medal.skippedBySpectatorGuard
        ? 'Spectating / Menu (skipped)'
        : medal.displayTag
        ? `"${medal.rawText}" -> ${medal.displayTag}`
        : `"${medal.rawText || '—'}" (${medal.gatePassed ? 'gate PASS' : 'gate SKIP'})`;
      const bannerSummary = banner.displayTag
        ? `"${banner.rawText}" -> ${banner.displayTag}`
        : `"${banner.rawText || '—'}" (${banner.gatePassed ? 'gate PASS' : 'gate SKIP'})`;
      const kfSummary =
        killFeed.lines.map((l) => l.rawText).slice(0, 2).join(' / ') || '—';
      const pipsSummary = alivePips.clutchContext
        ? `${alivePips.leftAlive}v${alivePips.rightAlive} (${alivePips.clutchContext} Clutch)`
        : `${alivePips.leftAlive}v${alivePips.rightAlive}`;

      setStatusMessage(
        `Medal: ${medalSummary} | Banner: ${bannerSummary} | Kill-Feed: "${kfSummary}" | Alive Pips: ${pipsSummary}`
      );
    } catch {
      setStatusMessage('Inspect Current Frame encountered an OCR error. Check that the video frame is loaded.');
    } finally {
      setInspectingFrame(false);
    }
  };

  // Toggle "Create Audio-Only Clips" and re-cluster existing events immediately
  const handleToggleCreateAudioOnlyClips = (nextVal: boolean) => {
    setCreateAudioOnlyClips(nextVal);
    if (detectedEvents.length > 0) {
      const nextClips = clusterEventsIntoClips(detectedEvents, {
        gameId: currentPreset.id,
        gameName: currentPreset.name,
        durationSec,
        preRollSec,
        postRollSec,
        mergeWindowSec,
        createAudioOnlyClips: nextVal,
      });
      setClips(nextClips);
      setSelectedClipId((prev) =>
        prev && nextClips.some((c) => c.id === prev) ? prev : nextClips[0]?.id ?? null
      );
    }
  };

  // Full-Video & 3-4hr+ Stream Local Scanner
  // Pass 1 (Unified): Independent Medal-Label OCR + Change-Gated Kill-Feed OCR (fused within 2.5s)
  //                   + Relaxed Round-End Banner OCR + 0.05ms Defuse Alive-Pip Clutch Counter
  const runFullScan = useCallback(async () => {
    if (isScanning) {
      scanAbortRef.current = true;
      return;
    }

    const enabledRules = rules.filter((r) => r.enabled);
    const medalLabelActive = medalLabelConfig.enabled;
    const ocrActive = ocrConfig.enabled && ocrConfig.playerName.trim().length >= 2;
    const bannerActive = bannerConfig.enabled;
    const audioActive = audioEnabled && audioAnalysis.hasAudio && !audioSkippedLargeVod;

    if (
      !medalLabelActive &&
      !ocrActive &&
      !bannerActive &&
      !(audioActive && createAudioOnlyClips) &&
      enabledRules.length === 0
    ) {
      setStatusMessage(
        'Enable Medal-Label OCR, Kill-Feed OCR (with username), Round Banner OCR, or Medal Matchers in Detector before scanning.'
      );
      return;
    }

    setReferenceImage(null);
    setReferenceImageName('');
    setCropTarget(null);
    scanAbortRef.current = false;
    setIsScanning(true);
    setScanProgress(0);
    setIsPlaying(false);

    const rangeStart = Math.max(0, Math.min(durationSec - 0.5, scanSettings.rangeStartSec));
    const rangeEnd = Math.max(
      rangeStart + 1,
      Math.min(durationSec, scanSettings.rangeEndSec || durationSec)
    );
    const stepSec =
      sourceMode === 'demo'
        ? Math.min(1.0, scanSettings.sampleIntervalSec)
        : Math.max(0.5, scanSettings.sampleIntervalSec);
    const totalSteps = Math.max(1, Math.floor((rangeEnd - rangeStart) / stepSec));

    setScanTelemetry({
      framesChecked: 0,
      totalFrames: totalSteps,
      ocrRuns: 0,
      ocrSkippedByGate: 0,
      bannerOcrRuns: 0,
      medalRefinements: 0,
      clutchEventsFound: 0,
      etaSec: 0,
      currentScanSec: rangeStart,
    });

    setStatusMessage(
      `Pass 1: Scanning ${formatTimecode(rangeStart)} → ${formatTimecode(rangeEnd)} every ${stepSec}s (${
        [
          medalLabelActive ? 'Medal-Label OCR' : '',
          ocrActive ? 'Kill-Feed OCR' : '',
          bannerActive ? 'Round Banner OCR' : '',
          alivePipsConfig.enabled ? '1vX Clutch Pips' : '',
        ]
          .filter(Boolean)
          .join(' + ') || 'Visual Detectors'
      })...`
    );

    const raw = ensureRawCanvas();
    const rawCtx = raw.getContext('2d', { willReadFrequently: true });
    if (!rawCtx) {
      setIsScanning(false);
      return;
    }

    // Offscreen confirm canvas for optional standalone Medal Matchers (+0.35s Stationary Guard)
    const confirmCanvas = document.createElement('canvas');
    confirmCanvas.width = raw.width;
    confirmCanvas.height = raw.height;
    const confirmCtx = confirmCanvas.getContext('2d', { willReadFrequently: true });

    const foundEvents: DetectedEvent[] = [];
    const lastHitByRule: Record<string, number> = {};
    const lastOcrHitByKey: Record<string, number> = {};
    const lastMedalHitByTag: Record<string, number> = {};
    let lastBannerHitSec = -999;
    let eventSeq = 0;
    let prevGateSig: Uint8Array | null = null;
    let prevMedalSig: Uint8Array | null = null;
    let prevBannerSig: Uint8Array | null = null;
    let ocrRuns = 0;
    let ocrSkippedByGate = 0;
    let bannerOcrRuns = 0;
    let medalRefinements = 0;
    let clutchEventsFound = 0;
    const scanWallStart = performance.now();

    const flushLiveClips = () => {
      const snapEvents = [...foundEvents];
      const candidates = buildCandidateMoments(snapEvents);
      const liveClips = clusterEventsIntoClips(snapEvents, {
        gameId: currentPreset.id,
        gameName: currentPreset.name,
        durationSec,
        preRollSec,
        postRollSec,
        mergeWindowSec,
        createAudioOnlyClips,
      });
      setDetectedEvents(snapEvents);
      setCandidateMoments(candidates);
      setClips(liveClips);
    };

    // Stage 1: Instant Web Audio Action Peaks (for videos <= 220 MB)
    // Always extracted for timeline waveform & confidence boost; only spawns standalone clips if createAudioOnlyClips is ON.
    const audioPeaks = audioActive
      ? detectAudioPeaks(audioAnalysis, { sensitivity: audioSensitivity }).filter(
          (pk) => pk.timestampSec >= rangeStart && pk.timestampSec <= rangeEnd
        )
      : [];

    for (const pk of audioPeaks) {
      foundEvents.push({
        id: `ev-audio-${Math.round(pk.timestampSec * 100)}-${++eventSeq}`,
        timestampSec: pk.timestampSec,
        ruleId: 'audio-peak',
        ruleName: 'Audio Action Peak',
        category: 'kill',
        source: 'audio',
        fusedSources: ['audio'],
        tag: 'Audio Peak',
        nccScore: pk.energy,
        hsvCoverage: pk.transient,
        detailText: `Energy ${Math.round(pk.energy * 100)}%`,
        color: '#F59E0B',
      });
    }
    if (foundEvents.length > 0) flushLiveClips();

    const seekVideoTo = (video: HTMLVideoElement, sec: number) =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('seeked', finish);
          resolve();
        };
        video.addEventListener('seeked', finish, { once: true });
        setTimeout(finish, 900);
        video.currentTime = Math.min(durationSec - 0.05, Math.max(0, sec));
      });

    const processFrameAt = async (
      t: number,
      ocrSource: HTMLCanvasElement | HTMLVideoElement
    ) => {
      let addedNewEvent = false;
      let frameAliveReading: AlivePipsReading | null = null;
      const readAlivePipsOnce = (): string | undefined => {
        if (!alivePipsConfig.enabled) return undefined;
        if (!frameAliveReading) {
          frameAliveReading = inspectDefuseAlivePips(
            ocrSource,
            alivePipsConfig.left,
            alivePipsConfig.right
          );
        }
        return frameAliveReading.clutchContext;
      };

      // Optional standalone Medal Matchers (disabled by default) with Stationary Confirmation Guard
      if (enabledRules.length > 0) {
        const evals = evaluateFrameCV(raw, enabledRules, customTemplates);
        for (const ev of evals) {
          if (!ev.triggered) continue;
          const rule = enabledRules.find((r) => r.id === ev.ruleId);
          if (!rule) continue;
          const cooldown = rule.cooldownSec ?? 2.0;
          const prev = lastHitByRule[ev.ruleId] ?? -999;
          if (t - prev < cooldown) continue;

          let confirmed = true;
          if (ev.bestMatchBox && confirmCtx && t + 0.35 < durationSec) {
            const checkT = Math.min(durationSec - 0.05, t + 0.35);
            if (sourceMode === 'demo') {
              renderDemoGameplayFrame(
                confirmCtx,
                confirmCanvas.width,
                confirmCanvas.height,
                currentReel,
                checkT
              );
              const stationary = verifyMedalStationaryAtBox(
                confirmCanvas,
                rule,
                customTemplates,
                ev.bestMatchBox
              );
              confirmed = Boolean(stationary?.triggered);
            } else if (ocrSource instanceof HTMLVideoElement) {
              await seekVideoTo(ocrSource, checkT);
              confirmCtx.drawImage(ocrSource, 0, 0, confirmCanvas.width, confirmCanvas.height);
              const stationary = verifyMedalStationaryAtBox(
                confirmCanvas,
                rule,
                customTemplates,
                ev.bestMatchBox
              );
              confirmed = Boolean(stationary?.triggered);
              if (medalLabelActive || ocrActive || bannerActive) {
                await seekVideoTo(ocrSource, t);
              }
            }
          }

          if (!confirmed) continue;

          lastHitByRule[ev.ruleId] = t;
          foundEvents.push({
            id: `ev-${ev.ruleId}-${Math.round(t * 100)}-${++eventSeq}`,
            timestampSec: Number(t.toFixed(2)),
            ruleId: ev.ruleId,
            ruleName: ev.ruleName,
            category: ev.category,
            source: 'medal',
            nccScore: ev.nccScore,
            hsvCoverage: ev.hsvCoverage,
            color: ev.color,
          });
          addedNewEvent = true;
        }
      }

      // Layer 1A: Pass 1 Independent Medal-Label OCR + 0.05ms Alive-Player / Spectator Guard
      if (medalLabelActive) {
        const aliveGuard = inspectAlivePlayerHudGuard(ocrSource);
        if (!aliveGuard.isAlive) {
          // Local player is DEAD/SPECTATING or in Buy Menu / Scoreboard / Intro — skip Medal OCR
          prevMedalSig = null;
          ocrSkippedByGate++;
        } else {
          const medalGate = inspectMedalLabelActivity(
            ocrSource,
            medalLabelConfig.roi,
            prevMedalSig
          );
          prevMedalSig = medalGate.signature;
          const shouldRunMedal = scanSettings.useChangeGate
            ? medalGate.shouldRunOcr
            : medalGate.hasWhiteText;

          if (!shouldRunMedal) {
            ocrSkippedByGate++;
          } else {
            ocrRuns++;
            try {
              const medalRes = await runMedalLabelOcrOnFrame(
                ocrSource,
                medalLabelConfig.roi,
                medalLabelConfig.minSimilarity,
                true,
                medalGate,
                true,
                aliveGuard
              );

              if (medalRes.tag && medalRes.category && medalRes.displayTag) {
                const prevTagT = lastMedalHitByTag[medalRes.tag] ?? -999;
                if (t - prevTagT >= 2.2) {
                  lastMedalHitByTag[medalRes.tag] = t;
                  medalRefinements++;

                  const clutchContext = readAlivePipsOnce();
                  if (clutchContext) clutchEventsFound++;

                  // Fuse with any Kill-Feed kill/headshot event within 2.5s into one high-confidence event
                  const nearbyKfIdx = foundEvents.findIndex(
                    (ev) =>
                      ev.source === 'ocr' &&
                      ev.category !== 'death' &&
                      Math.abs(ev.timestampSec - t) <= 2.5
                  );

                  if (nearbyKfIdx >= 0) {
                    const baseEv = foundEvents[nearbyKfIdx];
                    const fusedCategory: EventCategory =
                      medalRes.category !== 'kill' ? medalRes.category : baseEv.category;
                    const mergedClutch = baseEv.clutchContext ?? clutchContext;
                    const mergedSources = Array.from(
                      new Set<ClipSource>([
                        ...(baseEv.fusedSources ?? ['killfeed']),
                        'medal_ocr',
                        ...(mergedClutch ? (['alive_pips'] as ClipSource[]) : []),
                      ])
                    );
                    foundEvents[nearbyKfIdx] = {
                      ...baseEv,
                      category: fusedCategory,
                      fusedSources: mergedSources,
                      tag: medalRes.displayTag,
                      medalBadge: medalRes.displayTag,
                      medalTag: medalRes.tag,
                      streakCount: medalRes.streakCount ?? baseEv.streakCount,
                      clutchContext: mergedClutch,
                      nccScore: Math.max(baseEv.nccScore, medalRes.similarity),
                      ruleName: `Kill-Feed + Medal (${medalRes.displayTag})`,
                      color: mergedClutch
                        ? '#FF5420'
                        : fusedCategory === 'headshot'
                        ? '#F59E0B'
                        : fusedCategory === 'ace' || fusedCategory === 'multi_kill'
                        ? '#FF5420'
                        : baseEv.color,
                    };
                  } else {
                    const sources: ClipSource[] = clutchContext
                      ? ['medal_ocr', 'alive_pips']
                      : ['medal_ocr'];
                    foundEvents.push({
                      id: `ev-medal-ocr-${medalRes.tag}-${Math.round(t * 100)}-${++eventSeq}`,
                      timestampSec: Number(t.toFixed(2)),
                      ruleId: 'medal-label-ocr',
                      ruleName: `Medal OCR (${medalRes.displayTag})`,
                      category: medalRes.category,
                      source: 'medal_ocr',
                      fusedSources: sources,
                      nccScore: medalRes.similarity,
                      hsvCoverage: 1,
                      detailText: medalRes.rawText,
                      tag: medalRes.displayTag,
                      medalBadge: medalRes.displayTag,
                      medalTag: medalRes.tag,
                      streakCount: medalRes.streakCount,
                      clutchContext,
                      color: clutchContext
                        ? '#FF5420'
                        : medalRes.category === 'headshot'
                        ? '#F59E0B'
                        : medalRes.category === 'ace' || medalRes.category === 'multi_kill'
                        ? '#FF5420'
                        : '#38BDF8',
                    });
                  }
                  addedNewEvent = true;
                }
              }
            } catch {
              // Keep scanning if a single medal OCR frame throws
            }
          }
        }
      }

      // Layer 1B: Pass 1 Change-Gated Kill-Feed Username OCR (parallel + 2.5s fusion with Medal OCR)
      if (ocrActive) {
        let shouldRunOcr = true;
        if (scanSettings.useChangeGate) {
          const gate = inspectKillFeedActivity(ocrSource, ocrConfig.roi, prevGateSig);
          prevGateSig = gate.signature;
          shouldRunOcr = gate.shouldRunOcr;
          if (!shouldRunOcr) {
            ocrSkippedByGate++;
          }
        }

        if (shouldRunOcr) {
          ocrRuns++;
          try {
            const ocrRes = await runKillFeedOcrOnFrame(
              ocrSource,
              ocrConfig.roi,
              ocrConfig.playerName,
              ocrConfig.minSimilarity,
              ocrConfig.detectDeaths
            );

            for (const line of ocrRes.lines) {
              if (!line.category) continue;
              const dedupeKey = `${line.category}:${line.rawText.slice(0, 16).toLowerCase()}`;
              const prev = lastOcrHitByKey[dedupeKey] ?? -999;
              if (t - prev >= 4.0) {
                lastOcrHitByKey[dedupeKey] = t;

                let clutchContext: string | undefined;
                if (line.category === 'kill' || line.category === 'headshot') {
                  clutchContext = readAlivePipsOnce();
                  if (clutchContext) clutchEventsFound++;
                }

                // Fuse with a Medal-Label OCR hit within 2.5s into one high-confidence event
                if (line.category === 'kill' || line.category === 'headshot') {
                  const nearbyMedalIdx = foundEvents.findIndex(
                    (ev) =>
                      ev.source === 'medal_ocr' &&
                      Math.abs(ev.timestampSec - t) <= 2.5
                  );
                  if (nearbyMedalIdx >= 0) {
                    const baseEv = foundEvents[nearbyMedalIdx];
                    const mergedClutch = baseEv.clutchContext ?? clutchContext;
                    const mergedSources = Array.from(
                      new Set<ClipSource>([
                        ...(baseEv.fusedSources ?? ['medal_ocr']),
                        'killfeed',
                        ...(mergedClutch ? (['alive_pips'] as ClipSource[]) : []),
                      ])
                    );
                    const upgradedCat: EventCategory =
                      baseEv.category === 'kill' && line.category === 'headshot'
                        ? 'headshot'
                        : baseEv.category;
                    foundEvents[nearbyMedalIdx] = {
                      ...baseEv,
                      category: upgradedCat,
                      fusedSources: mergedSources,
                      detailText: line.rawText,
                      tag:
                        upgradedCat === 'headshot' && baseEv.tag === 'Kill'
                          ? 'Headshot'
                          : baseEv.tag,
                      clutchContext: mergedClutch,
                      nccScore: Math.max(baseEv.nccScore, line.similarity),
                      ruleName: `Kill-Feed + Medal (${baseEv.medalBadge ?? baseEv.tag ?? 'Kill'})`,
                    };
                    addedNewEvent = true;
                    continue;
                  }
                }

                const sources: ClipSource[] = clutchContext
                  ? ['killfeed', 'alive_pips']
                  : ['killfeed'];

                foundEvents.push({
                  id: `ev-ocr-${line.category}-${Math.round(t * 100)}-${++eventSeq}`,
                  timestampSec: Number(t.toFixed(2)),
                  ruleId: 'killfeed-ocr',
                  ruleName:
                    line.category === 'headshot'
                      ? 'Kill-Feed Headshot (OCR)'
                      : line.category === 'death'
                      ? 'Kill-Feed Death (OCR)'
                      : 'Kill-Feed Kill (OCR)',
                  category: line.category,
                  source: 'ocr',
                  fusedSources: sources,
                  tag:
                    line.category === 'headshot'
                      ? 'Headshot'
                      : line.category === 'death'
                      ? 'Death'
                      : 'Kill',
                  nccScore: line.similarity,
                  hsvCoverage: 1,
                  detailText: line.rawText,
                  clutchContext,
                  color: clutchContext
                    ? '#FF5420'
                    : line.category === 'headshot'
                    ? '#F59E0B'
                    : line.category === 'death'
                    ? '#EF4444'
                    : '#38BDF8',
                });
                addedNewEvent = true;
              }
            }
          } catch {
            // Keep scanning even if one OCR frame fails
          }
        }
      }

      // Layer 2: Relaxed Critical Ops Round-End Banner OCR (white 1.2%–30% + transitions >= 16 + diff > 2%, 8s cooldown)
      if (bannerActive && t - lastBannerHitSec >= 8.0) {
        const bannerGate = inspectBannerActivity(ocrSource, bannerConfig.roi, prevBannerSig);
        prevBannerSig = bannerGate.signature;
        const shouldRunBanner = scanSettings.useChangeGate
          ? bannerGate.shouldRunOcr
          : bannerGate.hasBannerContrast;

        if (shouldRunBanner) {
          bannerOcrRuns++;
          try {
            const bannerRes = await runBannerOcrOnFrame(
              ocrSource,
              bannerConfig.roi,
              bannerConfig.minSimilarity,
              bannerGate
            );
            if (bannerRes.category && bannerRes.matchedKeyword) {
              lastBannerHitSec = t;
              const displayTag =
                bannerRes.displayTag ?? bannerKeywordToDisplayTag(bannerRes.matchedKeyword);
              foundEvents.push({
                id: `ev-banner-round_win-${Math.round(t * 100)}-${++eventSeq}`,
                timestampSec: Number(t.toFixed(2)),
                ruleId: 'banner-ocr',
                ruleName: `Round-End Banner (${displayTag})`,
                category: 'round_win',
                source: 'banner',
                fusedSources: ['banner_ocr'],
                tag: displayTag,
                nccScore: bannerRes.similarity,
                hsvCoverage: 1,
                detailText: bannerRes.matchedKeyword,
                color: '#10B981',
              });
              addedNewEvent = true;
            }
          } catch {
            // Ignore transient OCR error on single banner frame
          }
        }
      }

      if (addedNewEvent) {
        flushLiveClips();
      }
    };

    const updateTelemetry = (stepIdx: number, t: number) => {
      const done = Math.max(1, stepIdx);
      const elapsedSec = (performance.now() - scanWallStart) / 1000;
      const secPerFrame = elapsedSec / done;
      const remainingFrames = Math.max(0, totalSteps - stepIdx);
      const etaSec = Math.round(remainingFrames * secPerFrame);
      setScanProgress(Math.round((stepIdx / totalSteps) * 100));
      setScanTelemetry({
        framesChecked: stepIdx,
        totalFrames: totalSteps,
        ocrRuns,
        ocrSkippedByGate,
        bannerOcrRuns,
        medalRefinements,
        clutchEventsFound,
        etaSec,
        currentScanSec: t,
      });
    };

    const video = sourceMode === 'upload' ? videoRef.current : null;
    const origTime = video ? video.currentTime : 0;
    if (video) video.pause();

    if (sourceMode === 'demo') {
      for (let i = 0; i <= totalSteps; i++) {
        if (scanAbortRef.current) break;
        const t = Math.min(rangeEnd, rangeStart + i * stepSec);
        renderDemoGameplayFrame(rawCtx, raw.width, raw.height, currentReel, t);
        await processFrameAt(t, raw);

        if (i % 2 === 0 || i === totalSteps) {
          updateTelemetry(i, t);
          await new Promise((r) => setTimeout(r, 4));
        }
      }
    } else if (video) {
      for (let i = 0; i <= totalSteps; i++) {
        if (scanAbortRef.current) break;
        const t = Math.min(rangeEnd - 0.05, rangeStart + i * stepSec);
        await seekVideoTo(video, t);
        if (enabledRules.length > 0) {
          rawCtx.drawImage(video, 0, 0, raw.width, raw.height);
        }
        await processFrameAt(t, video);

        if (i % 2 === 0 || i === totalSteps) {
          updateTelemetry(i, t);
        }
      }
    }

    if (video) {
      video.currentTime = origTime;
    }

    const candidates = buildCandidateMoments(foundEvents);
    const generatedClips = clusterEventsIntoClips(foundEvents, {
      gameId: currentPreset.id,
      gameName: currentPreset.name,
      durationSec,
      preRollSec,
      postRollSec,
      mergeWindowSec,
      createAudioOnlyClips,
    });

    setDetectedEvents(foundEvents);
    setCandidateMoments(candidates);
    setClips(generatedClips);
    setSelectedClipId((prev) => prev ?? generatedClips[0]?.id ?? null);
    setIsScanning(false);
    setScanProgress(scanAbortRef.current ? scanProgress : 100);
    setRightTab('clips');
    setIsPlaying(true);

    const kfCount = foundEvents.filter((e) => e.source === 'ocr').length;
    const medalCount = foundEvents.filter(
      (e) => e.source === 'medal_ocr' || e.fusedSources?.includes('medal_ocr')
    ).length;
    const bannerCount = foundEvents.filter((e) => e.source === 'banner').length;
    const audioCount = foundEvents.filter((e) => e.source === 'audio').length;

    if (generatedClips.length > 0) {
      setStatusMessage(
        `${scanAbortRef.current ? 'Stopped early' : 'Scan complete'}: ${medalCount} Medal OCR · ${kfCount} Kill-Feed · ${clutchEventsFound} 1vX Clutch · ${bannerCount} Round Wins · ${audioCount} Audio (${ocrRuns} OCR, ${ocrSkippedByGate} skipped) → ${generatedClips.length} clip${generatedClips.length === 1 ? '' : 's'}.`
      );
    } else {
      setStatusMessage(
        `No kills or round banners matched (${ocrRuns} OCR, ${bannerOcrRuns} Banner, ${ocrSkippedByGate} skipped). Pause on a kill/win frame and click Inspect Current Frame in Detector.`
      );
    }
  }, [
    isScanning,
    rules,
    ocrConfig,
    medalLabelConfig,
    bannerConfig,
    alivePipsConfig,
    audioEnabled,
    createAudioOnlyClips,
    audioAnalysis,
    audioSkippedLargeVod,
    audioSensitivity,
    scanSettings,
    ensureRawCanvas,
    sourceMode,
    durationSec,
    currentReel,
    customTemplates,
    currentPreset.id,
    currentPreset.name,
    preRollSec,
    postRollSec,
    mergeWindowSec,
    scanProgress,
  ]);

  // Fast initial demo auto-scan on demo reel switch
  useEffect(() => {
    if (sourceMode !== 'demo') return;
    const demoAudio = buildDemoAudioResult(currentReel);
    setAudioAnalysis(demoAudio);

    const foundEvents: DetectedEvent[] = [];

    const parseDemoMedalTag = (
      txt?: string
    ): { tag?: MedalLabelTag; badge?: string; category?: EventCategory; streak?: number } => {
      if (!txt) return {};
      const up = txt.toUpperCase();
      if (up.includes('ACE')) return { tag: 'ace', badge: '5K Ace', category: 'ace', streak: 5 };
      if (up.includes('QUADRUPLE'))
        return { tag: 'quadruple', badge: '4K Quad', category: 'multi_kill', streak: 4 };
      if (up.includes('TRIPLE'))
        return { tag: 'triple', badge: '3K Triple', category: 'multi_kill', streak: 3 };
      if (up.includes('DOUBLE'))
        return { tag: 'double', badge: '2K Double', category: 'multi_kill', streak: 2 };
      if (up.includes('NO SCOPE') || up.includes('NOSCOPE'))
        return { tag: 'noscope', badge: 'No-Scope', category: 'noscope' };
      if (up.includes('KNIFE')) return { tag: 'knife', badge: 'Knife', category: 'knife' };
      if (up.includes('HEADSHOT')) return { tag: 'headshot', badge: 'Headshot', category: 'headshot' };
      if (up.includes('KILL')) return { tag: 'kill', badge: 'Kill', category: 'kill' };
      return {};
    };

    for (const m of currentReel.moments) {
      if (m.category === 'round_win' || m.category === 'victory') {
        const bannerTag = bannerKeywordToDisplayTag(m.label);
        foundEvents.push({
          id: `ev-demo-banner-${m.category}-${Math.round(m.timeSec * 100)}`,
          timestampSec: m.timeSec,
          ruleId: 'banner-ocr',
          ruleName: `Round-End Banner (${bannerTag})`,
          category: 'round_win',
          source: 'banner',
          fusedSources: ['banner_ocr'],
          tag: bannerTag,
          nccScore: 0.98,
          hsvCoverage: 1,
          detailText: m.label,
          color: '#10B981',
        });
        continue;
      }

      const feedLine =
        m.category === 'death'
          ? `EnemySniper ${m.weapon || 'RIFLE'} ${currentReel.creator}`
          : `${currentReel.creator} ${m.weapon || 'RIFLE'} ${m.victim || 'Enemy'}`;
      const medal = parseDemoMedalTag(m.medalLabelText);
      let clutchContext: string | undefined;
      if (m.leftAlive !== undefined && m.rightAlive !== undefined) {
        if (m.leftAlive === 1 && m.rightAlive >= 2) clutchContext = `1v${m.rightAlive}`;
        else if (m.rightAlive === 1 && m.leftAlive >= 2) clutchContext = `1v${m.leftAlive}`;
      }

      const demoSources: ClipSource[] = ['killfeed'];
      if (medal.badge) demoSources.push('medal_ocr');
      if (clutchContext) demoSources.push('alive_pips');

      foundEvents.push({
        id: `ev-demo-ocr-${m.category}-${Math.round(m.timeSec * 100)}`,
        timestampSec: m.timeSec,
        ruleId: 'killfeed-ocr',
        ruleName: medal.badge
          ? `Kill-Feed + Medal (${medal.badge})`
          : m.category === 'headshot'
          ? 'Kill-Feed Headshot (OCR)'
          : m.category === 'death'
          ? 'Kill-Feed Death (OCR)'
          : 'Kill-Feed Kill (OCR)',
        category: medal.category ?? m.category,
        source: 'ocr',
        fusedSources: demoSources,
        tag:
          medal.badge ??
          (m.category === 'headshot' ? 'Headshot' : m.category === 'death' ? 'Death' : 'Kill'),
        nccScore: 0.96,
        hsvCoverage: 1,
        detailText: feedLine,
        medalBadge: medal.badge,
        medalTag: medal.tag,
        streakCount: medal.streak,
        clutchContext,
        color: clutchContext
          ? '#FF5420'
          : m.category === 'headshot'
          ? '#F59E0B'
          : m.category === 'death'
          ? '#EF4444'
          : '#38BDF8',
      });
    }

    const candidates = buildCandidateMoments(foundEvents);
    const generatedClips = clusterEventsIntoClips(foundEvents, {
      gameId: currentPreset.id,
      gameName: currentPreset.name,
      durationSec: currentReel.durationSec,
      preRollSec,
      postRollSec,
      mergeWindowSec,
      createAudioOnlyClips,
    });
    setDetectedEvents(foundEvents);
    setCandidateMoments(candidates);
    setClips(generatedClips);
    setSelectedClipId(generatedClips[0]?.id ?? null);
    setStatusMessage(
      `Ready on ${currentReel.title}: ${generatedClips.length} demo clip${
        generatedClips.length === 1 ? '' : 's'
      } previewed. Drag HUD Guides on the video for stretched/mobile layouts, or upload your VOD and click Scan Video.`
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedReelId, sourceMode]);

  // Main 60fps Playback & Live Multi-Scale CV Render Loop
  useEffect(() => {
    if (isScanning || isExporting) return;

    const raw = ensureRawCanvas();
    let rafId = 0;
    let frameTick = 0;
    let cachedEvals: FrameRuleEvaluation[] = [];

    const loop = (now: number) => {
      if (lastRafRef.current === null) lastRafRef.current = now;
      const dt = Math.min(0.05, (now - lastRafRef.current) / 1000);
      lastRafRef.current = now;

      let t = timeRef.current;

      if (referenceImage) {
        const rawCtx = raw.getContext('2d', { willReadFrequently: true });
        if (rawCtx) {
          rawCtx.fillStyle = '#09090B';
          rawCtx.fillRect(0, 0, raw.width, raw.height);
          rawCtx.drawImage(referenceImage, 0, 0, raw.width, raw.height);
        }
      } else if (sourceMode === 'demo') {
        if (isPlaying && !cropTarget) {
          t += dt;
          if (loopSelectedClip && selectedClip) {
            if (t < selectedClip.startSec || t > selectedClip.endSec) {
              t = selectedClip.startSec;
            }
          } else if (t >= durationSec) {
            t = 0;
          }
          timeRef.current = t;
        }
        const rawCtx = raw.getContext('2d', { willReadFrequently: true });
        if (rawCtx) {
          renderDemoGameplayFrame(rawCtx, raw.width, raw.height, currentReel, t);
        }
      } else if (videoRef.current) {
        const video = videoRef.current;
        if (isPlaying && !cropTarget && video.paused && video.readyState >= 2) {
          video.play().catch(() => {});
        } else if ((!isPlaying || cropTarget) && !video.paused) {
          video.pause();
        }
        t = video.currentTime || 0;
        if (loopSelectedClip && selectedClip && isPlaying && !cropTarget) {
          if (t < selectedClip.startSec || t > selectedClip.endSec) {
            video.currentTime = selectedClip.startSec;
            t = selectedClip.startSec;
          }
        }
        timeRef.current = t;
        if (video.readyState >= 2) {
          const rawCtx = raw.getContext('2d', { willReadFrequently: true });
          if (rawCtx) {
            rawCtx.drawImage(video, 0, 0, raw.width, raw.height);
          }
        }
      }

      frameTick++;
      if (frameTick % 4 === 0 || !isPlaying || referenceImage !== null) {
        const hasEnabledRules = rules.some((r) => r.enabled);
        if (hasEnabledRules || rightTab === 'rules') {
          cachedEvals = evaluateFrameCV(raw, rules, customTemplates, rightTab === 'rules');
          setLiveEvaluations(cachedEvals);
        } else if (cachedEvals.length > 0) {
          cachedEvals = [];
          setLiveEvaluations([]);
        }
        if (alivePipsConfig.enabled && (showOverlay || rightTab === 'rules')) {
          const pipSource = getHighResFrameSource() ?? raw;
          setLiveAliveReading(
            inspectDefuseAlivePips(pipSource, alivePipsConfig.left, alivePipsConfig.right)
          );
        }
        setCurrentTime(t);
      }

      const out = displayCanvasRef.current;
      const outCtx = out?.getContext('2d');
      if (out && outCtx) {
        const activeCaption = selectedClip?.caption ?? '';
        renderCompositeFrame(
          outCtx,
          out.width,
          out.height,
          raw,
          t,
          cachedEvals.filter((ev) => {
            const rule = rules.find((r) => r.id === ev.ruleId);
            return rule?.enabled;
          }),
          aspectPreset,
          showOverlay,
          activeCaption
        );
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      lastRafRef.current = null;
    };
  }, [
    isScanning,
    isExporting,
    referenceImage,
    cropTarget,
    sourceMode,
    isPlaying,
    loopSelectedClip,
    selectedClip,
    durationSec,
    currentReel,
    rules,
    customTemplates,
    aspectPreset,
    showOverlay,
    rightTab,
    alivePipsConfig,
    ensureRawCanvas,
    getHighResFrameSource,
    renderCompositeFrame,
  ]);

  // Draw live 3× zoomed loupe while dragging a crop box on the canvas
  useEffect(() => {
    if (!cropTarget || !dragCurrent || !loupeCanvasRef.current || !rawFrameCanvasRef.current) {
      return;
    }
    const raw = rawFrameCanvasRef.current;
    const loupe = loupeCanvasRef.current;
    const lctx = loupe.getContext('2d');
    if (!lctx) return;

    const sampleSize = 48;
    const cx = dragCurrent.x * raw.width;
    const cy = dragCurrent.y * raw.height;
    const sx = Math.max(0, Math.min(raw.width - sampleSize, cx - sampleSize / 2));
    const sy = Math.max(0, Math.min(raw.height - sampleSize, cy - sampleSize / 2));

    lctx.imageSmoothingEnabled = false;
    lctx.clearRect(0, 0, loupe.width, loupe.height);
    lctx.drawImage(raw, sx, sy, sampleSize, sampleSize, 0, 0, loupe.width, loupe.height);

    lctx.strokeStyle =
      cropTarget.type === 'killfeed'
        ? '#38BDF8'
        : cropTarget.type === 'banner'
        ? '#F59E0B'
        : '#FF5420';
    lctx.lineWidth = 1;
    lctx.beginPath();
    lctx.moveTo(loupe.width / 2, 0);
    lctx.lineTo(loupe.width / 2, loupe.height);
    lctx.moveTo(0, loupe.height / 2);
    lctx.lineTo(loupe.width, loupe.height / 2);
    lctx.stroke();
  }, [cropTarget, dragCurrent]);

  const seekToTime = (sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec, sec));
    timeRef.current = clamped;
    setCurrentTime(clamped);
    if (sourceMode === 'upload' && videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  // Rule Mutation Handler (auto-persists calibrations to localStorage for built-in game)
  const handleUpdateRule = useCallback(
    (id: string, patch: Partial<DetectorRule>) => {
      setRules((prev) => {
        const next = prev.map((r) => (r.id === id ? { ...r, ...patch } : r));
        persistCurrentCalibration(next);
        return next;
      });
    },
    [persistCurrentCalibration]
  );

  // Update Kill-Feed OCR settings & persist to localStorage
  const handleChangeOcrConfig = useCallback(
    (patch: Partial<OcrKillFeedConfig>) => {
      setOcrConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(rules, next, bannerConfig, medalLabelConfig, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, rules, bannerConfig, medalLabelConfig, alivePipsConfig]
  );

  // Update Medal-Label OCR settings & persist to localStorage
  const handleChangeMedalLabelConfig = useCallback(
    (patch: Partial<MedalLabelOcrConfig>) => {
      setMedalLabelConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(rules, ocrConfig, bannerConfig, next, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, rules, ocrConfig, bannerConfig, alivePipsConfig]
  );

  // Update Round-End Banner OCR settings & persist to localStorage
  const handleChangeBannerConfig = useCallback(
    (patch: Partial<BannerOcrConfig>) => {
      setBannerConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(rules, ocrConfig, next, medalLabelConfig, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, rules, ocrConfig, medalLabelConfig, alivePipsConfig]
  );

  // Update Defuse Alive-Pips coordinates/enabled & persist to localStorage
  const handleChangeAlivePipsConfig = useCallback(
    (patch: Partial<AlivePipsConfig>) => {
      setAlivePipsConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(rules, ocrConfig, bannerConfig, medalLabelConfig, next);
        return next;
      });
    },
    [persistCurrentCalibration, rules, ocrConfig, bannerConfig, medalLabelConfig]
  );

  // Assign a bundled real PNG medal asset (e.g. Critical Ops Renewed Medals) to an active rule
  const handleSelectMedalAsset = async (ruleId: string, asset: PresetMedalAsset) => {
    try {
      const targetRule = rules.find((r) => r.id === ruleId);
      const baseSize = computeMedalBaseSize(
        WORKING_FRAME_HEIGHT,
        targetRule?.medalHeightRatio ?? DEFAULT_MEDAL_HEIGHT_RATIO
      );
      const { compiled, extractedHsv, suggestedMinCoverage } = await compileTemplateFromDataUrl(
        ruleId,
        asset.imageUrl,
        baseSize
      );
      setCustomTemplates((prev) => ({ ...prev, [ruleId]: compiled }));
      handleUpdateRule(ruleId, {
        assetImageUrl: asset.imageUrl,
        customTemplateDataUrl: compiled.dataUrl,
        ringColor: asset.ringColor,
        hsvRange: extractedHsv,
        hsvMinCoverage: suggestedMinCoverage,
        method: 'edge_masked',
        multiScale: true,
        calibrated: true,
      });
      setStatusMessage(
        `Assigned "${asset.label}" PNG (${asset.ringColor} ring) using Eroded Shield Sobel + Two-Zone Gate (0.85×/1.0×/1.15×).`
      );
    } catch {
      setStatusMessage(`Could not load "${asset.label}" PNG template.`);
    }
  };

  // Start On-Canvas Drag-to-Crop Mode for a Medal Rule
  const handleStartCanvasCrop = (ruleId: string) => {
    if (cropTarget?.type === 'rule' && cropTarget.ruleId === ruleId) {
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    setIsPlaying(false);
    setAspectPreset('16:9');
    setCropTarget({ type: 'rule', ruleId });
    setSelectedRuleId(ruleId);
    setDragStart(null);
    setDragCurrent(null);
    const rule = rules.find((r) => r.id === ruleId);
    setStatusMessage(
      `Crop mode active for "${rule?.name ?? 'Icon'}": drag a tight box around the icon on the canvas.`
    );
  };

  // Start On-Canvas Drag-to-Crop Mode for Kill-Feed OCR ROI
  const handleStartKillFeedCrop = () => {
    if (cropTarget?.type === 'killfeed') {
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    setIsPlaying(false);
    setAspectPreset('16:9');
    setCropTarget({ type: 'killfeed' });
    setDragStart(null);
    setDragCurrent(null);
    setStatusMessage(
      'Kill-Feed OCR crop active: drag a box covering the kill-feed rows on your video.'
    );
  };

  // Start On-Canvas Drag-to-Crop Mode for Medal-Label OCR ROI
  const handleStartMedalLabelCrop = () => {
    if (cropTarget?.type === 'medallabel') {
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    setIsPlaying(false);
    setAspectPreset('16:9');
    setCropTarget({ type: 'medallabel' });
    setDragStart(null);
    setDragCurrent(null);
    setStatusMessage(
      'Medal-Label OCR crop active: drag a tight box around the white text under the medal (e.g. HEADSHOT / DOUBLE KILL).'
    );
  };

  // Start On-Canvas Drag-to-Crop Mode for Round-End Banner OCR ROI
  const handleStartBannerCrop = () => {
    if (cropTarget?.type === 'banner') {
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    setIsPlaying(false);
    setAspectPreset('16:9');
    setCropTarget({ type: 'banner' });
    setDragStart(null);
    setDragCurrent(null);
    setStatusMessage(
      'Round Banner OCR crop active: drag a horizontal strip over the dark COALITION WIN / BREACH WIN bar.'
    );
  };

  // Load a static gameplay screenshot onto the canvas for easy icon cropping
  const handleLoadReferenceScreenshot = (ruleId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setReferenceImage(img);
        setReferenceImageName(file.name);
        setIsPlaying(false);
        setAspectPreset('16:9');
        setSelectedRuleId(ruleId);
        setCropTarget({ type: 'rule', ruleId });
        setDragStart(null);
        setDragCurrent(null);
        setStatusMessage(
          `Loaded screenshot "${file.name}". Drag a box directly around the icon to calibrate it.`
        );
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Complete a dragged crop box on the canvas (Kill-Feed / Medal-Label / Round Banner / Medal Template)
  const finalizeCanvasCrop = (rect: NormalizedRect) => {
    if (!cropTarget || !rawFrameCanvasRef.current) return;
    if (rect.w < 0.008 || rect.h < 0.008) {
      setStatusMessage('Selection was too small—drag a slightly wider box on the canvas.');
      return;
    }

    if (cropTarget.type === 'killfeed') {
      const cleanRoi: NormalizedRect = {
        x: Number(rect.x.toFixed(4)),
        y: Number(rect.y.toFixed(4)),
        w: Number(rect.w.toFixed(4)),
        h: Number(rect.h.toFixed(4)),
      };
      handleChangeOcrConfig({ roi: cleanRoi, enabled: true });
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      setStatusMessage(
        `Updated Kill-Feed OCR box (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Auto-saved locally.`
      );
      return;
    }

    if (cropTarget.type === 'medallabel') {
      const cleanRoi: NormalizedRect = {
        x: Number(rect.x.toFixed(4)),
        y: Number(rect.y.toFixed(4)),
        w: Number(rect.w.toFixed(4)),
        h: Number(rect.h.toFixed(4)),
      };
      handleChangeMedalLabelConfig({ roi: cleanRoi, enabled: true });
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      setStatusMessage(
        `Updated Medal-Label OCR box (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Click Test Medal Label to verify.`
      );
      return;
    }

    if (cropTarget.type === 'banner') {
      const cleanRoi: NormalizedRect = {
        x: Number(rect.x.toFixed(4)),
        y: Number(rect.y.toFixed(4)),
        w: Number(rect.w.toFixed(4)),
        h: Number(rect.h.toFixed(4)),
      };
      handleChangeBannerConfig({ roi: cleanRoi, enabled: true });
      setCropTarget(null);
      setDragStart(null);
      setDragCurrent(null);
      setStatusMessage(
        `Updated Round Banner OCR strip (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Click Test Banner Frame to verify.`
      );
      return;
    }

    const ruleId = cropTarget.ruleId;
    const raw = rawFrameCanvasRef.current;
    const highResSource = getHighResFrameSource() ?? raw;
    const srcW =
      highResSource instanceof HTMLVideoElement
        ? highResSource.videoWidth
        : highResSource instanceof HTMLImageElement
        ? highResSource.naturalWidth
        : highResSource.width;
    const srcH =
      highResSource instanceof HTMLVideoElement
        ? highResSource.videoHeight
        : highResSource instanceof HTMLImageElement
        ? highResSource.naturalHeight
        : highResSource.height;

    const sx = Math.floor(rect.x * srcW);
    const sy = Math.floor(rect.y * srcH);
    const sw = Math.max(6, Math.floor(rect.w * srcW));
    const sh = Math.max(6, Math.floor(rect.h * srcH));

    const cropCanvas = document.createElement('canvas');
    const aspect = sw / sh;
    const clampedAspect = Math.max(0.55, Math.min(1.8, aspect));
    cropCanvas.height = 64;
    cropCanvas.width = Math.max(36, Math.round(64 * clampedAspect));
    const cctx = cropCanvas.getContext('2d');
    if (!cctx) return;

    cctx.drawImage(highResSource, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);

    // Override medalHeightRatio automatically from the user's cropped medal box
    const croppedHeightRatio = Number(rect.h.toFixed(4));
    const targetBaseSize = computeMedalBaseSize(WORKING_FRAME_HEIGHT, croppedHeightRatio);
    const compiled = compileTemplateFromCanvas(ruleId, cropCanvas, targetBaseSize, 'calibrated');
    const { hsvRange, suggestedMinCoverage } = extractDominantHsvFromCanvas(cropCanvas);
    const paddedRoi = computePaddedSearchRoi(rect);

    const nextTemplates = { ...customTemplates, [ruleId]: compiled };
    setCustomTemplates(nextTemplates);

    const updatedRules = rules.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            customTemplateDataUrl: compiled.dataUrl,
            templateNormW: Number(rect.w.toFixed(4)),
            templateNormH: croppedHeightRatio,
            medalHeightRatio: croppedHeightRatio,
            roi: paddedRoi,
            hsvRange,
            hsvMinCoverage: suggestedMinCoverage,
            method: 'edge_masked' as const,
            multiScale: true,
            calibrated: true,
          }
        : r
    );
    setRules(updatedRules);
    persistCurrentCalibration(updatedRules);

    const verifiedEvals = evaluateFrameCV(raw, updatedRules, nextTemplates, true);
    setLiveEvaluations(verifiedEvals);
    const verifiedHit = verifiedEvals.find((ev) => ev.ruleId === ruleId);

    const ruleName = rules.find((r) => r.id === ruleId)?.name ?? 'Icon';
    setCropTarget(null);
    setDragStart(null);
    setDragCurrent(null);

    setStatusMessage(
      `Calibrated "${ruleName}" (base ${targetBaseSize}px, 0.85×/1.0×/1.15×). Live verify: ${
        verifiedHit?.rejectionReason
          ? verifiedHit.rejectionReason
          : `Edge ${(verifiedHit?.nccScore ?? 0).toFixed(2)} @ ${(
              verifiedHit?.matchedScale ?? 1
            )
              .toFixed(2)
              .replace(/0$/, '')}×`
      }.`
    );
  };

  const handleUploadTemplateFile = async (ruleId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      try {
        const { compiled, extractedHsv, suggestedMinCoverage } =
          await compileTemplateFromDataUrl(ruleId, dataUrl);
        setCustomTemplates((prev) => ({ ...prev, [ruleId]: compiled }));
        handleUpdateRule(ruleId, {
          customTemplateDataUrl: compiled.dataUrl,
          hsvRange: extractedHsv,
          hsvMinCoverage: suggestedMinCoverage,
          method: 'edge_masked',
          multiScale: true,
          calibrated: true,
        });
        setStatusMessage(
          `Loaded "${file.name}" into Masked Edge 3-scale pyramid + auto-HSV.`
        );
      } catch {
        setStatusMessage('Could not decode that image file as a template.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureTemplateFromFrame = (ruleId: string) => {
    const rule = rules.find((r) => r.id === ruleId);
    const raw = rawFrameCanvasRef.current;
    if (!rule || !raw) return;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = 64;
    cropCanvas.height = 64;
    const cctx = cropCanvas.getContext('2d');
    if (!cctx) return;

    const sx = Math.floor(rule.roi.x * raw.width);
    const sy = Math.floor(rule.roi.y * raw.height);
    const sw = Math.max(8, Math.floor(rule.roi.w * raw.width));
    const sh = Math.max(8, Math.floor(rule.roi.h * raw.height));
    cctx.drawImage(raw, sx, sy, sw, sh, 0, 0, 64, 64);

    const targetBaseSize = computeMedalBaseSize(
      WORKING_FRAME_HEIGHT,
      rule.medalHeightRatio ?? DEFAULT_MEDAL_HEIGHT_RATIO
    );
    const compiled = compileTemplateFromCanvas(ruleId, cropCanvas, targetBaseSize, 'calibrated');
    const { hsvRange, suggestedMinCoverage } = extractDominantHsvFromCanvas(cropCanvas);
    setCustomTemplates((prev) => ({ ...prev, [ruleId]: compiled }));
    handleUpdateRule(ruleId, {
      customTemplateDataUrl: compiled.dataUrl,
      hsvRange,
      hsvMinCoverage: suggestedMinCoverage,
      method: 'edge_masked',
      multiScale: true,
      calibrated: true,
    });
    setStatusMessage(
      `Captured Eroded Shield 3-scale template from ROI box at ${formatTimecode(timeRef.current)}.`
    );
  };

  const handleVerifyCurrentFrame = (ruleId: string) => {
    const raw = rawFrameCanvasRef.current;
    if (!raw) return;
    const evals = evaluateFrameCV(raw, rules, customTemplates, true);
    setLiveEvaluations(evals);
    const hit = evals.find((e) => e.ruleId === ruleId);
    if (!hit) return;
    setStatusMessage(
      `Verified "${hit.ruleName}": ${
        hit.triggered
          ? `Match Confirmed (${hit.nccScore.toFixed(2)} @ ${hit.matchedScale
              .toFixed(2)
              .replace(/0$/, '')}×)`
          : hit.rejectionReason ?? `Below Threshold (${hit.nccScore.toFixed(2)})`
      }.`
    );
  };

  // Export / Import / Reset Built-in Preset Calibration Pack
  const handleExportCalibrationPack = () => {
    const pack = buildCalibrationPack(currentPreset, rules, {
      playerName: ocrConfig.playerName,
      killFeedRoi: ocrConfig.roi,
      medalLabelRoi: medalLabelConfig.roi,
      roundBannerRoi: bannerConfig.roi,
      bannerRoi: bannerConfig.roi,
      leftAlivePips: alivePipsConfig.left,
      rightAlivePips: alivePipsConfig.right,
    });
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flareclip-${currentPreset.id}-pack.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatusMessage(`Exported ${currentPreset.name} detector & HUD calibration pack (.json).`);
  };

  const handleImportCalibrationPack = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const text = reader.result as string;
      const { pack, error } = parseImportedCalibrationPack(text, currentPreset.id);
      if (error || !pack) {
        setStatusMessage(error ?? 'Could not import calibration pack.');
        return;
      }
      const hydrated = applyCalibrationPackToPreset(currentPreset, pack);
      setRules(hydrated);
      const nextOcr: OcrKillFeedConfig = {
        ...ocrConfig,
        playerName: pack.playerName ?? ocrConfig.playerName,
        roi: pack.killFeedRoi ? { ...pack.killFeedRoi } : ocrConfig.roi,
      };
      const nextMedalLabel: MedalLabelOcrConfig = {
        ...medalLabelConfig,
        roi: pack.medalLabelRoi ? { ...pack.medalLabelRoi } : medalLabelConfig.roi,
      };
      const importedBanner = pack.roundBannerRoi ?? pack.bannerRoi;
      const nextBanner: BannerOcrConfig = {
        ...bannerConfig,
        roi: importedBanner ? { ...importedBanner } : bannerConfig.roi,
      };
      const nextPips: AlivePipsConfig = {
        ...alivePipsConfig,
        left: pack.leftAlivePips
          ? pack.leftAlivePips.map((p) => ({ ...p }))
          : alivePipsConfig.left,
        right: pack.rightAlivePips
          ? pack.rightAlivePips.map((p) => ({ ...p }))
          : alivePipsConfig.right,
      };
      setOcrConfig(nextOcr);
      setMedalLabelConfig(nextMedalLabel);
      setBannerConfig(nextBanner);
      setAlivePipsConfig(nextPips);
      persistCurrentCalibration(hydrated, nextOcr, nextBanner, nextMedalLabel, nextPips);
      await hydrateCompiledTemplates(hydrated);
      setStatusMessage(`Imported ${currentPreset.name} calibration pack from "${file.name}".`);
    };
    reader.readAsText(file);
  };

  const handleResetPresetCalibration = () => {
    clearPresetCalibration(currentPreset.id);
    const defaults = applyCalibrationPackToPreset(currentPreset, null);
    setRules(defaults);
    setOcrConfig((prev) => ({
      ...prev,
      roi: { ...currentPreset.killFeedRoi },
    }));
    setMedalLabelConfig((prev) => ({
      ...prev,
      roi: { ...currentPreset.medalLabelRoi },
    }));
    setBannerConfig((prev) => ({
      ...prev,
      roi: { ...currentPreset.roundBannerRoi },
    }));
    setAlivePipsConfig((prev) => ({
      ...prev,
      left: currentPreset.leftAlivePips.map((p) => ({ ...p })),
      right: currentPreset.rightAlivePips.map((p) => ({ ...p })),
    }));
    setCropTarget(null);
    hydrateCompiledTemplates(defaults);
    setStatusMessage(
      `Reset ${currentPreset.name} to exact default Kill-Feed, Medal-Label, Round Banner, and Alive-Pips coordinates.`
    );
  };

  // Canvas Pointer Handlers for Drag-to-Crop
  const getNormalizedPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropTarget) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPointer(e);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropTarget) return;
    const pt = getNormalizedPointer(e);
    setDragCurrent(pt);
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropTarget || !dragStart) return;
    const end = getNormalizedPointer(e);
    const x = Math.min(dragStart.x, end.x);
    const y = Math.min(dragStart.y, end.y);
    const w = Math.abs(end.x - dragStart.x);
    const h = Math.abs(end.y - dragStart.y);
    finalizeCanvasCrop({ x, y, w, h });
  };

  // Direct On-Canvas Draggable HUD Guides (move / resize all 4 boxes & auto-save to localStorage)
  const startHudGuideDrag = (
    e: React.PointerEvent<HTMLElement>,
    kind: HudGuideKind,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    const container = e.currentTarget.closest('[data-hud-stage]') as HTMLElement | null;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const startX = (e.clientX - rect.left) / rect.width;
    const startY = (e.clientY - rect.top) / rect.height;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (kind === 'pips') {
      setHudGuideDrag({
        kind: 'pips',
        mode: 'move',
        startX,
        startY,
        origLeftPips: alivePipsConfig.left.map((p) => ({ ...p })),
        origRightPips: alivePipsConfig.right.map((p) => ({ ...p })),
      });
      return;
    }

    const origRect =
      kind === 'killfeed'
        ? { ...ocrConfig.roi }
        : kind === 'medallabel'
        ? { ...medalLabelConfig.roi }
        : { ...bannerConfig.roi };

    setHudGuideDrag({
      kind,
      mode,
      startX,
      startY,
      origRect,
    });
  };

  const handleHudGuidePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!hudGuideDrag) return;
    const container = e.currentTarget.closest('[data-hud-stage]') as HTMLElement | null;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const curX = (e.clientX - rect.left) / rect.width;
    const curY = (e.clientY - rect.top) / rect.height;
    const dx = curX - hudGuideDrag.startX;
    const dy = curY - hudGuideDrag.startY;

    if (hudGuideDrag.kind === 'pips' && hudGuideDrag.origLeftPips && hudGuideDrag.origRightPips) {
      const all = [...hudGuideDrag.origLeftPips, ...hudGuideDrag.origRightPips];
      const minX = Math.min(...all.map((p) => p.x));
      const maxX = Math.max(...all.map((p) => p.x));
      const minY = Math.min(...all.map((p) => p.y));
      const maxY = Math.max(...all.map((p) => p.y));
      const clampedDx = Math.max(0.015 - minX, Math.min(0.985 - maxX, dx));
      const clampedDy = Math.max(0.02 - minY, Math.min(0.98 - maxY, dy));

      const nextLeft = hudGuideDrag.origLeftPips.map((p) => ({
        x: Number((p.x + clampedDx).toFixed(4)),
        y: Number((p.y + clampedDy).toFixed(4)),
      }));
      const nextRight = hudGuideDrag.origRightPips.map((p) => ({
        x: Number((p.x + clampedDx).toFixed(4)),
        y: Number((p.y + clampedDy).toFixed(4)),
      }));
      setAlivePipsConfig((prev) => ({ ...prev, left: nextLeft, right: nextRight }));
      return;
    }

    if (!hudGuideDrag.origRect) return;
    const o = hudGuideDrag.origRect;
    let nextRect: NormalizedRect;
    if (hudGuideDrag.mode === 'move') {
      const nx = Math.max(0, Math.min(1 - o.w, o.x + dx));
      const ny = Math.max(0, Math.min(1 - o.h, o.y + dy));
      nextRect = {
        x: Number(nx.toFixed(4)),
        y: Number(ny.toFixed(4)),
        w: o.w,
        h: o.h,
      };
    } else {
      const nw = Math.max(0.04, Math.min(1 - o.x, o.w + dx));
      const nh = Math.max(0.025, Math.min(1 - o.y, o.h + dy));
      nextRect = {
        x: o.x,
        y: o.y,
        w: Number(nw.toFixed(4)),
        h: Number(nh.toFixed(4)),
      };
    }

    if (hudGuideDrag.kind === 'killfeed') {
      setOcrConfig((prev) => ({ ...prev, roi: nextRect }));
    } else if (hudGuideDrag.kind === 'medallabel') {
      setMedalLabelConfig((prev) => ({ ...prev, roi: nextRect }));
    } else {
      setBannerConfig((prev) => ({ ...prev, roi: nextRect }));
    }
  };

  const handleHudGuidePointerUp = () => {
    if (!hudGuideDrag) return;
    persistCurrentCalibration(rules, ocrConfig, bannerConfig, medalLabelConfig, alivePipsConfig);
    setHudGuideDrag(null);
    setStatusMessage('Saved adjusted HUD Guide box to localStorage.');
  };

  const alivePipsBounds = useMemo(() => {
    const all = [...alivePipsConfig.left, ...alivePipsConfig.right];
    if (all.length === 0) return null;
    const minX = Math.max(0, Math.min(...all.map((p) => p.x)) - 0.012);
    const maxX = Math.min(1, Math.max(...all.map((p) => p.x)) + 0.012);
    const minY = Math.max(0, Math.min(...all.map((p) => p.y)) - 0.018);
    const maxY = Math.min(1, Math.max(...all.map((p) => p.y)) + 0.018);
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }, [alivePipsConfig.left, alivePipsConfig.right]);

  const activeDragRect: NormalizedRect | null =
    dragStart && dragCurrent
      ? {
          x: Math.min(dragStart.x, dragCurrent.x),
          y: Math.min(dragStart.y, dragCurrent.y),
          w: Math.abs(dragCurrent.x - dragStart.x),
          h: Math.abs(dragCurrent.y - dragStart.y),
        }
      : null;

  // Clip Mutation Handlers
  const updateSelectedClip = (patch: Partial<HighlightClip>) => {
    if (!selectedClipId) return;
    setClips((prev) =>
      prev.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c))
    );
  };

  const moveMontageClip = (clipId: string, dir: -1 | 1) => {
    setClips((prev) => {
      const idx = prev.findIndex((c) => c.id === clipId);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  // Real Client-Side WebM Export using Canvas.captureStream + MediaRecorder
  const exportSegmentsAsWebM = async (segments: HighlightClip[], filenameBase: string) => {
    if (segments.length === 0 || isExporting) return;
    if (typeof MediaRecorder === 'undefined') {
      setStatusMessage('MediaRecorder is unavailable in this browser.');
      return;
    }

    setReferenceImage(null);
    setReferenceImageName('');
    setCropTarget(null);
    setIsExporting(true);
    setExportProgress(0);
    setIsPlaying(false);
    setStatusMessage(`Rendering ${filenameBase}.webm locally...`);

    const isVertical = aspectPreset !== '16:9';
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = isVertical ? 540 : 960;
    exportCanvas.height = isVertical ? 960 : 540;
    const ectx = exportCanvas.getContext('2d');
    const raw = ensureRawCanvas();
    const rawCtx = raw.getContext('2d', { willReadFrequently: true });

    if (!ectx || !rawCtx) {
      setIsExporting(false);
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';

    const stream = exportCanvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_500_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filenameBase}.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        resolve();
      };
    });

    recorder.start(200);

    const totalRenderSec = segments.reduce(
      (acc, seg) => acc + Math.max(0.5, seg.endSec - seg.startSec),
      0
    );
    let renderedSoFar = 0;

    for (const seg of segments) {
      const segDuration = Math.max(0.5, seg.endSec - seg.startSec);
      const fps = 24;
      const frameIntervalMs = Math.round(1000 / fps);
      const steps = Math.max(1, Math.round(segDuration * fps));

      if (sourceMode === 'upload' && videoRef.current) {
        const video = videoRef.current;
        video.currentTime = seg.startSec;
        await new Promise((r) => setTimeout(r, 120));
        await video.play().catch(() => {});

        const startWall = performance.now();
        while (
          video.currentTime < seg.endSec &&
          performance.now() - startWall < (segDuration + 1) * 1000
        ) {
          rawCtx.drawImage(video, 0, 0, raw.width, raw.height);
          renderCompositeFrame(
            ectx,
            exportCanvas.width,
            exportCanvas.height,
            raw,
            video.currentTime,
            [],
            aspectPreset,
            false,
            seg.caption
          );
          const prog = (renderedSoFar + (video.currentTime - seg.startSec)) / totalRenderSec;
          setExportProgress(Math.min(99, Math.round(prog * 100)));
          await new Promise((r) => setTimeout(r, 33));
        }
        video.pause();
        renderedSoFar += segDuration;
      } else {
        for (let f = 0; f < steps; f++) {
          const t = seg.startSec + (f / steps) * segDuration;
          renderDemoGameplayFrame(rawCtx, raw.width, raw.height, currentReel, t);
          renderCompositeFrame(
            ectx,
            exportCanvas.width,
            exportCanvas.height,
            raw,
            t,
            [],
            aspectPreset,
            false,
            seg.caption
          );
          renderedSoFar += segDuration / steps;
          if (f % 4 === 0) {
            setExportProgress(Math.min(99, Math.round((renderedSoFar / totalRenderSec) * 100)));
          }
          await new Promise((r) => setTimeout(r, frameIntervalMs));
        }
      }
    }

    recorder.stop();
    await donePromise;
    setIsExporting(false);
    setExportProgress(100);
    setStatusMessage(
      `Exported ${filenameBase}.webm (${isVertical ? '9:16 Vertical' : '16:9 Landscape'}).`
    );
  };

  // Exports full multi-signal manifest including Option-2-ready `candidateMoments`
  const exportDetectionManifestJson = () => {
    const payload = {
      generator:
        'FlareClip Critical Ops Detector (Kill-Feed OCR + Medal-Label OCR + Round Banner OCR + Defuse Alive-Pip Clutch)',
      preset: currentPreset.name,
      source: sourceMode === 'upload' ? uploadedVideoName : currentReel.title,
      durationSec,
      ocrConfig,
      medalLabelConfig,
      bannerConfig,
      alivePipsConfig,
      audioConfig: {
        enabled: audioEnabled,
        sensitivitySigma: audioSensitivity,
        hasAudio: audioAnalysis.hasAudio,
        peakCount: audioPeakCount,
      },
      rules: rules.map(
        ({
          id,
          name,
          category,
          method,
          roi,
          ringColor,
          medalHeightRatio,
          nccThreshold,
          hsvMinCoverage,
          hsvRange,
          multiScale,
        }) => ({
          id,
          name,
          category,
          method,
          ringColor,
          medalHeightRatio,
          multiScale: multiScale !== false,
          roi,
          nccThreshold,
          hsvMinCoverage,
          hsvRange,
        })
      ),
      candidateMoments,
      detectedEvents,
      clips: clips.map(
        ({
          id,
          title,
          startSec,
          endSec,
          primaryCategory,
          clutchContext,
          peakNcc,
          signals,
          sources,
          tags,
          inMontage,
        }) => ({
          id,
          title,
          startSec,
          endSec,
          primaryCategory,
          clutchContext,
          peakScore: Number(peakNcc.toFixed(3)),
          signals,
          sources,
          tags,
          inMontage,
        })
      ),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flareclip-${currentPreset.id}-detections.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatusMessage(
      'Downloaded detection manifest with Kill-Feed OCR, Medal-Label OCR, Round Banner, Clutch Pips, and candidate moments (.json).'
    );
  };

  const montageDuration = montageClips.reduce(
    (sum, c) => sum + Math.max(0, c.endSec - c.startSec),
    0
  );

  const isKillFeedCrop = cropTarget?.type === 'killfeed';
  const isMedalLabelCrop = cropTarget?.type === 'medallabel';
  const isBannerCrop = cropTarget?.type === 'banner';

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#09090B] text-[#FAFAFA]">
      <input
        ref={uploadInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className="hidden"
        onChange={handleVideoFileChange}
      />
      {uploadedVideoUrl && (
        <video
          ref={videoRef}
          src={uploadedVideoUrl}
          playsInline
          muted
          crossOrigin="anonymous"
          className="hidden"
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            if (vid.duration && isFinite(vid.duration)) {
              setDurationSec(vid.duration);
              setScanSettings((prev) => ({
                ...prev,
                rangeStartSec: 0,
                rangeEndSec: vid.duration,
              }));
              timeRef.current = 0;
              setCurrentTime(0);
            }
          }}
        />
      )}

      {/* Top Workspace Control Bar */}
      <div className="border-b border-white/[0.08] bg-[#111115]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="source-select" className="text-xs text-zinc-400 whitespace-nowrap">
                Source
              </label>
              <select
                id="source-select"
                value={sourceMode === 'upload' ? 'uploaded' : selectedReelId}
                onChange={(e) => {
                  if (e.target.value === 'upload-new') {
                    uploadInputRef.current?.click();
                  } else if (e.target.value !== 'uploaded') {
                    handleSelectDemoReel(e.target.value);
                  }
                }}
                className="rounded-lg border border-white/[0.1] bg-[#09090B] px-3 py-1.5 text-xs font-medium text-white focus:border-[#FF5420] focus:outline-none"
              >
                {sourceMode === 'upload' && (
                  <option value="uploaded">Local: {uploadedVideoName}</option>
                )}
                <optgroup label="Playable Demo Reels">
                  {DEMO_REELS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.gameName} — {r.title}
                    </option>
                  ))}
                </optgroup>
                <option value="upload-new">+ Upload Local Gameplay Video...</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="preset-select" className="text-xs text-zinc-400 whitespace-nowrap">
                Game Preset
              </label>
              <select
                id="preset-select"
                value={presetId}
                onChange={(e) => applyGamePreset(e.target.value)}
                className="rounded-lg border border-white/[0.1] bg-[#09090B] px-3 py-1.5 text-xs font-medium text-white focus:border-[#FF5420] focus:outline-none"
              >
                {GAME_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload MP4/WebM
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowGuideModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Guide &amp; Specs
            </button>

            <button
              type="button"
              onClick={() => setShowOverlay((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showOverlay
                  ? 'border-[#FF5420]/50 bg-[#FF5420]/10 text-[#FF6B3D]'
                  : 'border-white/[0.1] text-zinc-300 hover:text-white'
              }`}
            >
              {showOverlay ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {showOverlay ? 'HUD Guides On' : 'HUD Guides Off'}
            </button>

            <button
              type="button"
              onClick={runFullScan}
              disabled={isExporting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanSearch className="h-3.5 w-3.5" />
              {isScanning ? `Scanning ${scanProgress}% (Stop)` : 'Scan Video'}
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Studio Grid */}
      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-6 py-6 lg:grid-cols-12">
        {/* Left/Center Viewport & Timeline (8 cols) */}
        <div className="flex flex-col gap-5 lg:col-span-8">
          {/* Status / Crop Mode / Scan Progress Banner */}
          {(cropTarget || referenceImage || statusMessage || isScanning || isExporting) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#111115] px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-zinc-200 min-w-0">
                {cropTarget && (
                  <Crop
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isKillFeedCrop
                        ? 'text-sky-400'
                        : isBannerCrop
                        ? 'text-amber-400'
                        : 'text-[#FF5420]'
                    }`}
                  />
                )}
                <span className="truncate">
                  {isKillFeedCrop
                    ? 'Drag a rectangle over your game’s Kill-Feed rows (Critical Ops right side) for local OCR.'
                    : isMedalLabelCrop
                    ? 'Drag a tight box around the white Medal Label text (HEADSHOT / DOUBLE KILL / TRIPLE KILL / ACE).'
                    : isBannerCrop
                    ? 'Drag a horizontal strip over the dark Round-End Banner (COALITION WIN / BREACH WIN / ROUND WON).'
                    : cropTarget?.type === 'rule'
                    ? `Drag a tight rectangle around "${cropTargetRule?.name}" on the canvas below.`
                    : isScanning && scanTelemetry
                    ? `Scanning ${formatTimecode(scanTelemetry.currentScanSec)} · ${scanTelemetry.ocrRuns} OCR · ${scanTelemetry.bannerOcrRuns} Banner · ${scanTelemetry.clutchEventsFound} Clutch (${scanTelemetry.ocrSkippedByGate} skipped) · ${clips.length} clips · ETA ${formatTimecode(scanTelemetry.etaSec)}`
                    : referenceImage
                    ? `Inspecting reference screenshot: ${referenceImageName}`
                    : statusMessage}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {cropTarget && (
                  <button
                    type="button"
                    onClick={() => {
                      setCropTarget(null);
                      setDragStart(null);
                      setDragCurrent(null);
                    }}
                    className="rounded-md border border-white/[0.12] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:text-white cursor-pointer"
                  >
                    Cancel Crop
                  </button>
                )}

                {referenceImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setReferenceImage(null);
                      setReferenceImageName('');
                      setCropTarget(null);
                      setStatusMessage('Returned to gameplay video.');
                    }}
                    className="rounded-md bg-[#FF5420] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#FF6B3D] cursor-pointer"
                  >
                    Return to Video
                  </button>
                )}

                {(isScanning || isExporting) && (
                  <div className="flex items-center gap-2.5">
                    <div className="h-1.5 w-28 overflow-hidden rounded-full bg-white/[0.1]">
                      <div
                        className="h-full bg-[#FF5420] transition-all duration-150"
                        style={{ width: `${isExporting ? exportProgress : scanProgress}%` }}
                      />
                    </div>
                    <span className="font-mono text-zinc-200 tabular-nums">
                      {isExporting ? exportProgress : scanProgress}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Canvas Player Stage */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-[#09090B] p-1 border border-white/[0.06]">
                {(
                  [
                    { id: '16:9', label: '16:9 Landscape', icon: Monitor },
                    { id: '9:16-center', label: '9:16 Center', icon: Smartphone },
                    { id: '9:16-split', label: '9:16 Split Cam', icon: Layers },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={cropTarget !== null || referenceImage !== null}
                    onClick={() => setAspectPreset(id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                      aspectPreset === id && !cropTarget
                        ? 'bg-[#FF5420] text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {aspectPreset === '9:16-split' && sourceMode === 'upload' && !cropTarget && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-zinc-400">Webcam corner</span>
                  <select
                    value={facecamCorner}
                    onChange={(e) => setFacecamCorner(e.target.value as FacecamCorner)}
                    className="rounded-md border border-white/[0.1] bg-[#09090B] px-2 py-1 text-xs text-zinc-200 focus:border-[#FF5420] focus:outline-none"
                  >
                    <option value="bottom-left">Bottom-Left</option>
                    <option value="bottom-right">Bottom-Right</option>
                    <option value="top-left">Top-Left</option>
                    <option value="top-right">Top-Right</option>
                  </select>
                </div>
              )}

              <div className="font-mono text-xs text-zinc-400 tabular-nums">
                {referenceImage
                  ? 'Calibration Screenshot'
                  : `${formatTimecode(currentTime)} / ${formatTimecode(durationSec)}`}
              </div>
            </div>

            {/* 16:9 Canvas Stage + Draggable HUD Guides + Interactive Drag-to-Crop Overlay & Loupe */}
            <div
              data-hud-stage
              className="relative aspect-video w-full overflow-hidden rounded-lg border border-white/[0.06] bg-[#09090B] select-none"
            >
              <canvas
                ref={displayCanvasRef}
                width={960}
                height={540}
                className="h-full w-full object-contain"
              />

              {/* Direct Draggable / Resizable Critical Ops HUD Guide Handles */}
              {showOverlay &&
                aspectPreset === '16:9' &&
                !cropTarget &&
                !isScanning &&
                !isExporting && (
                  <div className="pointer-events-none absolute inset-0 z-10">
                    {ocrConfig.enabled && (
                      <div
                        onPointerDown={(e) => startHudGuideDrag(e, 'killfeed', 'move')}
                        onPointerMove={handleHudGuidePointerMove}
                        onPointerUp={handleHudGuidePointerUp}
                        title="Drag to move Kill-Feed OCR box (auto-saves)"
                        className="pointer-events-auto absolute cursor-move hover:bg-sky-400/10"
                        style={{
                          left: `${ocrConfig.roi.x * 100}%`,
                          top: `${ocrConfig.roi.y * 100}%`,
                          width: `${ocrConfig.roi.w * 100}%`,
                          height: `${ocrConfig.roi.h * 100}%`,
                        }}
                      >
                        <div
                          onPointerDown={(e) => startHudGuideDrag(e, 'killfeed', 'resize')}
                          onPointerMove={handleHudGuidePointerMove}
                          onPointerUp={handleHudGuidePointerUp}
                          title="Drag corner to resize Kill-Feed box"
                          className="absolute -right-1 -bottom-1 h-2.5 w-2.5 cursor-nwse-resize rounded-xs bg-sky-400"
                        />
                      </div>
                    )}

                    {medalLabelConfig.enabled && (
                      <div
                        onPointerDown={(e) => startHudGuideDrag(e, 'medallabel', 'move')}
                        onPointerMove={handleHudGuidePointerMove}
                        onPointerUp={handleHudGuidePointerUp}
                        title="Drag to move Medal-Label OCR box (auto-saves)"
                        className="pointer-events-auto absolute cursor-move hover:bg-[#FF5420]/10"
                        style={{
                          left: `${medalLabelConfig.roi.x * 100}%`,
                          top: `${medalLabelConfig.roi.y * 100}%`,
                          width: `${medalLabelConfig.roi.w * 100}%`,
                          height: `${medalLabelConfig.roi.h * 100}%`,
                        }}
                      >
                        <div
                          onPointerDown={(e) => startHudGuideDrag(e, 'medallabel', 'resize')}
                          onPointerMove={handleHudGuidePointerMove}
                          onPointerUp={handleHudGuidePointerUp}
                          title="Drag corner to resize Medal-Label box"
                          className="absolute -right-1 -bottom-1 h-2.5 w-2.5 cursor-nwse-resize rounded-xs bg-[#FF5420]"
                        />
                      </div>
                    )}

                    {bannerConfig.enabled && (
                      <div
                        onPointerDown={(e) => startHudGuideDrag(e, 'banner', 'move')}
                        onPointerMove={handleHudGuidePointerMove}
                        onPointerUp={handleHudGuidePointerUp}
                        title="Drag to move Round-End Banner OCR box (auto-saves)"
                        className="pointer-events-auto absolute cursor-move hover:bg-amber-400/10"
                        style={{
                          left: `${bannerConfig.roi.x * 100}%`,
                          top: `${bannerConfig.roi.y * 100}%`,
                          width: `${bannerConfig.roi.w * 100}%`,
                          height: `${bannerConfig.roi.h * 100}%`,
                        }}
                      >
                        <div
                          onPointerDown={(e) => startHudGuideDrag(e, 'banner', 'resize')}
                          onPointerMove={handleHudGuidePointerMove}
                          onPointerUp={handleHudGuidePointerUp}
                          title="Drag corner to resize Round Banner box"
                          className="absolute -right-1 -bottom-1 h-2.5 w-2.5 cursor-nwse-resize rounded-xs bg-amber-400"
                        />
                      </div>
                    )}

                    {alivePipsConfig.enabled && alivePipsBounds && (
                      <div
                        onPointerDown={(e) => startHudGuideDrag(e, 'pips', 'move')}
                        onPointerMove={handleHudGuidePointerMove}
                        onPointerUp={handleHudGuidePointerUp}
                        title="Drag to align all 10 Defuse Alive Pips for stretched/mobile layouts (auto-saves)"
                        className="pointer-events-auto absolute cursor-move hover:bg-emerald-400/10"
                        style={{
                          left: `${alivePipsBounds.x * 100}%`,
                          top: `${alivePipsBounds.y * 100}%`,
                          width: `${alivePipsBounds.w * 100}%`,
                          height: `${alivePipsBounds.h * 100}%`,
                        }}
                      />
                    )}
                  </div>
                )}

              {cropTarget && (
                <div
                  onPointerDown={handleCropPointerDown}
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={handleCropPointerUp}
                  className="absolute inset-0 z-20 cursor-crosshair bg-black/25"
                >
                  {/* Active Drag Rectangle */}
                  {activeDragRect && activeDragRect.w > 0.004 && activeDragRect.h > 0.004 && (
                    <div
                      className={`pointer-events-none absolute border-2 ${
                        isKillFeedCrop
                          ? 'border-sky-400 bg-sky-400/15'
                          : isBannerCrop
                          ? 'border-amber-400 bg-amber-400/15'
                          : 'border-[#FF5420] bg-[#FF5420]/15'
                      }`}
                      style={{
                        left: `${activeDragRect.x * 100}%`,
                        top: `${activeDragRect.y * 100}%`,
                        width: `${activeDragRect.w * 100}%`,
                        height: `${activeDragRect.h * 100}%`,
                      }}
                    >
                      <div
                        className={`absolute -top-6 left-0 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white whitespace-nowrap tabular-nums ${
                          isKillFeedCrop
                            ? 'bg-sky-500'
                            : isBannerCrop
                            ? 'bg-amber-500 text-[#09090B]'
                            : 'bg-[#FF5420]'
                        }`}
                      >
                        {Math.round(activeDragRect.w * 100)}% × {Math.round(activeDragRect.h * 100)}%
                      </div>
                    </div>
                  )}

                  {/* 3x Zoomed Pixel Loupe Preview */}
                  {dragCurrent && (
                    <div
                      className={`pointer-events-none absolute top-3 z-30 overflow-hidden rounded-lg border border-white/25 bg-[#09090B] p-1 ${
                        dragCurrent.x > 0.65 ? 'left-3' : 'right-3'
                      }`}
                    >
                      <canvas
                        ref={loupeCanvasRef}
                        width={112}
                        height={112}
                        className="h-28 w-28 rounded"
                      />
                      <div className="mt-1 text-center font-mono text-[10px] text-zinc-300 tabular-nums">
                        3× Loupe · {Math.round(dragCurrent.x * 100)}%, {Math.round(dragCurrent.y * 100)}%
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Playback, Audio Energy Waveform & Multi-Signal Timeline */}
            <div className="mt-4 space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={referenceImage !== null || cropTarget !== null}
                  onClick={() => setIsPlaying((p) => !p)}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.04] text-white transition-colors hover:bg-white/[0.1] disabled:opacity-40 shrink-0 cursor-pointer"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>

                <button
                  type="button"
                  disabled={referenceImage !== null}
                  onClick={() => setLoopSelectedClip((v) => !v)}
                  title="Loop selected clip range"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                    loopSelectedClip
                      ? 'border-[#FF5420] bg-[#FF5420]/15 text-[#FF6B3D]'
                      : 'border-white/[0.1] text-zinc-300 hover:text-white'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                  Loop Clip
                </button>

                <div className="relative flex-1 py-1">
                  <div
                    className="relative h-9 w-full cursor-pointer overflow-hidden rounded-md border border-white/[0.08] bg-[#09090B]"
                    onClick={(e) => {
                      if (referenceImage) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = (e.clientX - rect.left) / rect.width;
                      seekToTime(ratio * durationSec);
                    }}
                  >
                    {/* Subtle Web Audio Energy Waveform */}
                    {timelineWaveformBars.length > 0 && (
                      <div className="pointer-events-none absolute inset-0 flex items-end gap-px px-0.5 py-1 opacity-55">
                        {timelineWaveformBars.map((level, i) => (
                          <div
                            key={i}
                            className="flex-1 rounded-t-[1px] bg-zinc-600"
                            style={{ height: `${Math.max(10, Math.round(level * 100))}%` }}
                          />
                        ))}
                      </div>
                    )}

                    {/* Active Clip Range Highlight */}
                    {selectedClip && (
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 bg-[#FF5420]/25 border-x border-[#FF5420]/70"
                        style={{
                          left: `${(selectedClip.startSec / Math.max(0.1, durationSec)) * 100}%`,
                          width: `${Math.max(
                            2,
                            ((selectedClip.endSec - selectedClip.startSec) /
                              Math.max(0.1, durationSec)) *
                              100
                          )}%`,
                        }}
                      />
                    )}

                    {/* Playback Progress Fill */}
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 left-0 bg-white/[0.07]"
                      style={{ width: `${(currentTime / Math.max(0.1, durationSec)) * 100}%` }}
                    />

                    {/* Multi-Signal Event Markers (OCR=Cyan, Audio=Amber, Medal=Rule Color) */}
                    {detectedEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          seekToTime(ev.timestampSec);
                        }}
                        title={`${SIGNAL_LABELS[ev.source]} · ${ev.ruleName} @ ${formatTimecode(
                          ev.timestampSec
                        )}${ev.detailText ? ` (${ev.detailText})` : ''}`}
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-5 w-1.5 rounded-[1px] transition-transform hover:scale-125 cursor-pointer"
                        style={{
                          left: `${(ev.timestampSec / Math.max(0.1, durationSec)) * 100}%`,
                          backgroundColor: ev.color,
                        }}
                      />
                    ))}

                    {/* Playhead Needle */}
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white"
                      style={{ left: `${(currentTime / Math.max(0.1, durationSec)) * 100}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Live Detector Summary Strip */}
              <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-3 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => setRightTab('rules')}
                  className="rounded-md bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                >
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    Kill-Feed OCR
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className={ocrConfig.enabled ? 'text-sky-400' : 'text-zinc-500'}>
                      {ocrConfig.enabled ? ocrConfig.playerName || 'Set IGN' : 'Off'}
                    </span>
                    <span className="text-zinc-500">{scanSettings.sampleIntervalSec}s</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRightTab('rules')}
                  className="rounded-md bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                >
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    Medal-Label OCR
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span
                      className={
                        medalLabelConfig.enabled ? 'text-[#FF6B3D]' : 'text-zinc-500'
                      }
                    >
                      {medalLabelConfig.enabled ? 'Pass 1' : 'Off'}
                    </span>
                    <span className="text-zinc-500">{scanSettings.sampleIntervalSec}s</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRightTab('rules')}
                  className="rounded-md bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                >
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    Round Banner
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className={bannerConfig.enabled ? 'text-amber-400' : 'text-zinc-500'}>
                      {bannerConfig.enabled ? 'Active' : 'Off'}
                    </span>
                    <span className="text-zinc-500">8s cd</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRightTab('rules')}
                  className="rounded-md bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                >
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    Defuse Alive Pips
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span
                      className={
                        liveAliveReading?.clutchContext
                          ? 'text-amber-400 font-semibold'
                          : alivePipsConfig.enabled
                          ? 'text-emerald-400'
                          : 'text-zinc-500'
                      }
                    >
                      {!alivePipsConfig.enabled
                        ? 'Off'
                        : liveAliveReading?.clutchContext
                        ? `Clutch ${liveAliveReading.clutchContext}`
                        : liveAliveReading
                        ? `${liveAliveReading.leftAlive}v${liveAliveReading.rightAlive}`
                        : 'Ready'}
                    </span>
                    <span className="text-zinc-500">0.05ms</span>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Selected Clip Trimmer & Export Controls */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-5">
            {selectedClip ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                      <span>Selected Clip · {selectedClip.gameName}</span>
                      <span className="font-mono tabular-nums text-zinc-200">
                        {selectedClip.events.length} hit{selectedClip.events.length === 1 ? '' : 's'}
                      </span>
                      {selectedClip.sources.map((src) => (
                        <span
                          key={src}
                          className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300"
                        >
                          {CLIP_SOURCE_LABELS[src]}
                        </span>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={selectedClip.title}
                      onChange={(e) => updateSelectedClip({ title: e.target.value })}
                      className="mt-1 w-full max-w-md bg-transparent font-display text-xl font-bold text-white focus:outline-none border-b border-transparent focus:border-[#FF5420]"
                    />
                    {selectedClip.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {selectedClip.tags.map((tag) => (
                          <span
                            key={tag}
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${getTagBadgeClass(
                              tag
                            )}`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedClip({ inMontage: !selectedClip.inMontage })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedClip.inMontage
                          ? 'border-[#FF5420]/50 bg-[#FF5420]/10 text-[#FF6B3D]'
                          : 'border-white/[0.12] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {selectedClip.inMontage ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      {selectedClip.inMontage ? 'In Montage' : 'Add to Montage'}
                    </button>

                    <button
                      type="button"
                      onClick={exportDetectionManifestJson}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileJson className="h-3.5 w-3.5" />
                      Export JSON
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() =>
                        exportSegmentsAsWebM(
                          [selectedClip],
                          selectedClip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5420] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export Clip (.webm)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-4 md:grid-cols-3">
                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="text-zinc-400">Trim Start (In)</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        {formatTimecode(selectedClip.startSec)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.5, selectedClip.endSec - 1)}
                      step={0.1}
                      value={selectedClip.startSec}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedClip({ startSec: val });
                        seekToTime(val);
                      }}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="text-zinc-400">Trim End (Out)</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        {formatTimecode(selectedClip.endSec)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(durationSec, selectedClip.startSec + 1)}
                      max={durationSec}
                      step={0.1}
                      value={selectedClip.endSec}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedClip({ endSec: val });
                      }}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Burn-in Caption</span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={burnCaption}
                          onChange={(e) => setBurnCaption(e.target.checked)}
                          className="accent-[#FF5420]"
                        />
                        Show
                      </label>
                    </div>
                    <input
                      type="text"
                      value={selectedClip.caption}
                      onChange={(e) => updateSelectedClip({ caption: e.target.value })}
                      placeholder="Short on-screen hook..."
                      className="w-full rounded-md border border-white/[0.1] bg-[#09090B] px-2.5 py-1 text-xs text-white focus:border-[#FF5420] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-between gap-4 py-4 text-center sm:flex-row sm:text-left">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">
                    No highlight clip selected
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    Set your In-Game Username in Detector or click Scan Video to extract highlights
                    via OCR, Audio Peaks, and Masked Edge Medals.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={runFullScan}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-2 text-xs font-semibold text-white hover:bg-[#FF6B3D] whitespace-nowrap cursor-pointer"
                >
                  <ScanSearch className="h-3.5 w-3.5" />
                  Scan Video
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Workbench Panel (4 cols) */}
        <aside className="flex flex-col rounded-xl border border-white/[0.08] bg-[#111115] lg:col-span-4">
          <div className="grid grid-cols-3 gap-1 border-b border-white/[0.08] p-2">
            <button
              type="button"
              onClick={() => setRightTab('clips')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                rightTab === 'clips'
                  ? 'bg-[#FF5420] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              Clips ({clips.length})
            </button>
            <button
              type="button"
              onClick={() => setRightTab('rules')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                rightTab === 'rules'
                  ? 'bg-[#FF5420] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Detector
            </button>
            <button
              type="button"
              onClick={() => setRightTab('montage')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                rightTab === 'montage'
                  ? 'bg-[#FF5420] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              Montage ({montageClips.length})
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 max-h-[820px]">
            {rightTab === 'clips' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1 rounded-lg bg-[#09090B] p-1 border border-white/[0.06]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'kill', label: 'Kills' },
                      { id: 'headshot', label: 'Headshots' },
                      { id: 'death', label: 'Deaths' },
                      { id: 'victory', label: 'Victory' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setClipFilter(f.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        clipFilter === f.id
                          ? 'bg-white/[0.12] text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredClips.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.06] bg-[#0D0D11] p-6 text-center">
                    <p className="text-sm font-medium text-zinc-200">No clips match this filter</p>
                    <p className="mt-1 text-xs text-zinc-400">
                      Open Detector to set your In-Game Username, verify Kill-Feed OCR, and click
                      Scan Video.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0D0D11]">
                    {filteredClips.map((clip) => {
                      const isActive = clip.id === selectedClipId;
                      return (
                        <div
                          key={clip.id}
                          onClick={() => {
                            setSelectedClipId(clip.id);
                            setLoopSelectedClip(true);
                            seekToTime(clip.startSec);
                            setIsPlaying(true);
                          }}
                          className={`p-3.5 transition-colors cursor-pointer ${
                            isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="font-display text-sm font-semibold text-white">
                              {clip.title}
                            </h4>
                            <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                              {(clip.endSec - clip.startSec).toFixed(1)}s
                            </span>
                          </div>

                          <div className="mt-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                            {formatTimecode(clip.startSec)} – {formatTimecode(clip.endSec)}
                          </div>

                          {/* Compact Colored Tag Pills */}
                          {clip.tags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {clip.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-tight ${getTagBadgeClass(
                                    tag
                                  )}`}
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Subtle Source Badges */}
                          {clip.sources.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {clip.sources.map((src) => (
                                <span
                                  key={src}
                                  className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400"
                                >
                                  {CLIP_SOURCE_LABELS[src]}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="mt-2.5 flex items-center justify-between text-xs">
                            <span className="truncate pr-2 text-zinc-500">
                              {clip.events.find((e) => e.detailText)?.detailText ??
                                clip.events
                                  .map((e) => e.ruleName)
                                  .slice(0, 2)
                                  .join(' + ')}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setClips((prev) =>
                                  prev.map((item) =>
                                    item.id === clip.id
                                      ? { ...item, inMontage: !item.inMontage }
                                      : item
                                  )
                                );
                              }}
                              className={`text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                clip.inMontage
                                  ? 'text-[#FF5420]'
                                  : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              {clip.inMontage ? 'Queued' : '+ Montage'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {rightTab === 'rules' && (
              <CvRuleInspector
                presetName={currentPreset.name}
                medalAssets={currentPreset.medalAssets}
                showHudGuides={showOverlay}
                onToggleHudGuides={() => setShowOverlay((v) => !v)}
                rules={rules}
                selectedRuleId={selectedRuleId}
                onSelectRule={setSelectedRuleId}
                onUpdateRule={handleUpdateRule}
                onSelectMedalAsset={handleSelectMedalAsset}
                onStartCanvasCrop={handleStartCanvasCrop}
                onStartKillFeedCrop={handleStartKillFeedCrop}
                onStartMedalLabelCrop={handleStartMedalLabelCrop}
                onStartBannerCrop={handleStartBannerCrop}
                onLoadReferenceScreenshot={handleLoadReferenceScreenshot}
                onUploadTemplateFile={handleUploadTemplateFile}
                onCaptureTemplateFromFrame={handleCaptureTemplateFromFrame}
                onVerifyCurrentFrame={handleVerifyCurrentFrame}
                onExportCalibrationPack={handleExportCalibrationPack}
                onImportCalibrationPack={handleImportCalibrationPack}
                onResetPresetCalibration={handleResetPresetCalibration}
                isCropModeActive={
                  cropTarget?.type === 'rule' && cropTarget.ruleId === selectedRuleId
                }
                isKillFeedCropActive={isKillFeedCrop}
                isMedalLabelCropActive={isMedalLabelCrop}
                isBannerCropActive={isBannerCrop}
                customTemplates={customTemplates}
                liveEvaluations={liveEvaluations}
                getSourceFrameCanvas={() => rawFrameCanvasRef.current}
                ocrConfig={ocrConfig}
                onChangeOcrConfig={handleChangeOcrConfig}
                onTestOcrFrame={handleTestOcrFrame}
                ocrTesting={ocrTesting}
                lastOcrResult={lastOcrResult}
                medalLabelConfig={medalLabelConfig}
                onChangeMedalLabelConfig={handleChangeMedalLabelConfig}
                onTestMedalLabelFrame={handleTestMedalLabelFrame}
                medalLabelTesting={medalLabelTesting}
                lastMedalLabelResult={lastMedalLabelResult}
                bannerConfig={bannerConfig}
                onChangeBannerConfig={handleChangeBannerConfig}
                onTestBannerFrame={handleTestBannerFrame}
                bannerTesting={bannerTesting}
                lastBannerResult={lastBannerResult}
                alivePipsConfig={alivePipsConfig}
                onChangeAlivePipsConfig={handleChangeAlivePipsConfig}
                liveAliveReading={liveAliveReading}
                onTestAlivePipsFrame={handleTestAlivePipsFrame}
                durationSec={durationSec}
                currentTime={currentTime}
                scanSettings={scanSettings}
                onChangeScanSettings={(patch) =>
                  setScanSettings((prev) => ({ ...prev, ...patch }))
                }
                onInspectCurrentFrame={handleInspectCurrentFrame}
                inspectingFrame={inspectingFrame}
                frameDebugResult={frameDebugResult}
                audioEnabled={audioEnabled}
                createAudioOnlyClips={createAudioOnlyClips}
                onToggleCreateAudioOnlyClips={handleToggleCreateAudioOnlyClips}
                audioSensitivity={audioSensitivity}
                audioAnalysis={audioAnalysis}
                audioPeakCount={audioPeakCount}
                audioSkippedLargeVod={audioSkippedLargeVod}
                onChangeAudioSettings={(patch) => {
                  if (patch.enabled !== undefined) setAudioEnabled(patch.enabled);
                  if (patch.sensitivity !== undefined) setAudioSensitivity(patch.sensitivity);
                }}
                preRollSec={preRollSec}
                postRollSec={postRollSec}
                mergeWindowSec={mergeWindowSec}
                onChangeClipSettings={(patch) => {
                  if (patch.preRollSec !== undefined) setPreRollSec(patch.preRollSec);
                  if (patch.postRollSec !== undefined) setPostRollSec(patch.postRollSec);
                  if (patch.mergeWindowSec !== undefined) setMergeWindowSec(patch.mergeWindowSec);
                }}
              />
            )}

            {rightTab === 'montage' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">
                      Highlight Montage Sequence
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                      {montageClips.length} clips · Total {formatTimecode(montageDuration)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={montageClips.length === 0 || isExporting}
                    onClick={() =>
                      exportSegmentsAsWebM(
                        montageClips,
                        `flareclip-${currentPreset.id}-montage`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5420] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Reel
                  </button>
                </div>

                {montageClips.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.06] bg-[#0D0D11] p-6 text-center">
                    <p className="text-sm font-medium text-zinc-200">Montage queue is empty</p>
                    <p className="mt-1 text-xs text-zinc-400">
                      Click + Montage on any detected clip to mash your best plays into one
                      vertical or widescreen reel.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0D0D11]">
                    {montageClips.map((clip, idx) => (
                      <div
                        key={clip.id}
                        className="flex items-center justify-between gap-2 p-3"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">
                            {String(idx + 1).padStart(2, '0')}. {clip.title}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                            {formatTimecode(clip.startSec)} – {formatTimecode(clip.endSec)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveMontageClip(clip.id, -1)}
                            aria-label="Move up"
                            className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveMontageClip(clip.id, 1)}
                            aria-label="Move down"
                            className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setClips((prev) =>
                                prev.map((c) =>
                                  c.id === clip.id ? { ...c, inMontage: false } : c
                                )
                              )
                            }
                            aria-label="Remove from montage"
                            className="rounded p-1 text-zinc-400 hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Studio Guide & Resource Usage Modal */}
      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="How to use FlareClip and resource usage"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="relative max-h-[88vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-white/[0.12] bg-[#0D0D11] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              aria-label="Close guide"
              className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-400 transition-colors hover:border-white/25 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <UsageGuideSection compact />
          </div>
        </div>
      )}
    </div>
  );
};
