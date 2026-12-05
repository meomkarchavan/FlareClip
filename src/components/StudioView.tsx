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
  Link2,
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
  Zap,
} from 'lucide-react';
import {
  checkHealth,
  exportClips,
  getMediaUrl,
  getYoutubeStreamUrl,
  LocalEngineHealth,
  PickedLocalFile,
  pickLocalFile,
  startScan,
  stopScan,
  subscribeScanEvents,
  uploadLocalFile,
} from '../cv/localEngineClient';
import {
  clearAllVodMemory,
  deleteVodMemory,
  formatRelativeTime,
  getVodKeyForFile,
  getVodKeyForYouTube,
  listRecentVods,
  loadVodMemory,
  saveVodMemory,
  VodMemoryEntry,
} from '../cv/vodMemoryStore';
import { CRITICAL_OPS_PRESET } from '../cv/presets';
import {
  AlivePipsConfig,
  AlivePipsReading,
  AspectPreset,
  AudioAnalysisResult,
  BannerFrameResult,
  BannerOcrConfig,
  CandidateMoment,
  ClipSource,
  DetectedEvent,
  DetectionSource,
  EventCategory,
  FrameInspectDebugResult,
  HighlightClip,
  LongVodScanSettings,
  MedalLabelFrameResult,
  MedalLabelOcrConfig,
  NormalizedPoint,
  NormalizedRect,
  OcrFrameResult,
  OcrKillFeedConfig,
  ScanTelemetry,
} from '../cv/types';
import {
  buildCandidateMoments,
  clusterEventsIntoClips,
  drawHudGuideOverlay,
  formatTimecode,
  inspectDefuseAlivePips,
} from '../cv/visionEngine';
import {
  analyzeVideoAudioFile,
  buildEmptyAudioResult,
  detectAudioPeaks,
} from '../cv/audioAnalyzer';
import {
  bannerKeywordToDisplayTag,
  createKillFeedCooldownState,
  inspectAlivePlayerHudGuard,
  inspectBannerActivity,
  inspectKillFeedActivity,
  inspectMedalLabelActivity,
  runBannerOcrOnFrame,
  runKillFeedOcrOnFrame,
  runMedalLabelOcrOnFrame,
  shouldEmitKillFeedLine,
} from '../cv/ocrEngine';
import {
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
type CropTarget = { type: 'killfeed' } | { type: 'medallabel' } | { type: 'banner' } | null;
type HudGuideKind = 'killfeed' | 'medallabel' | 'banner' | 'topRightHp' | 'pips';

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

function getCanvasTagColors(tag: string): { bg: string; border: string; text: string } {
  if (tag === 'Headshot') {
    return { bg: 'rgba(245, 158, 11, 0.22)', border: 'rgba(251, 191, 36, 0.65)', text: '#FCD34D' };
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
    return { bg: 'rgba(255, 84, 32, 0.24)', border: 'rgba(255, 84, 32, 0.72)', text: '#FF8A65' };
  }
  if (
    tag === 'Coalition Win' ||
    tag === 'Breach Win' ||
    tag === 'Victory' ||
    tag === 'Round Win'
  ) {
    return { bg: 'rgba(16, 185, 129, 0.22)', border: 'rgba(52, 211, 153, 0.65)', text: '#6EE7B7' };
  }
  if (tag === 'No-Scope' || tag === 'Knife' || tag === 'Wallbang') {
    return { bg: 'rgba(217, 70, 239, 0.22)', border: 'rgba(232, 121, 249, 0.65)', text: '#F0ABFC' };
  }
  if (tag === 'Kill') {
    return { bg: 'rgba(56, 189, 248, 0.22)', border: 'rgba(56, 189, 248, 0.65)', text: '#7DD3FC' };
  }
  if (tag === 'Death') {
    return { bg: 'rgba(239, 68, 68, 0.22)', border: 'rgba(248, 113, 113, 0.65)', text: '#FCA5A5' };
  }
  return { bg: 'rgba(255, 255, 255, 0.1)', border: 'rgba(255, 255, 255, 0.28)', text: '#E4E4E7' };
}

interface StudioViewProps {
  initialFile?: File | null;
  onConsumeInitialFile?: () => void;
  autoTriggerUpload?: boolean;
  onConsumeAutoUpload: () => void;
  externalUploadRef: React.MutableRefObject<(() => void) | null>;
}

export const StudioView: React.FC<StudioViewProps> = ({
  initialFile,
  onConsumeInitialFile,
  autoTriggerUpload,
  onConsumeAutoUpload,
  externalUploadRef,
}) => {
  const preset = CRITICAL_OPS_PRESET;

  // Uploaded Local Video State
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState<string>('');
  const [durationSec, setDurationSec] = useState<number>(0);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [restoredClipCount, setRestoredClipCount] = useState<number | null>(null);
  const [recentVods, setRecentVods] = useState<VodMemoryEntry[]>(() =>
    listRecentVods(),
  );
  const lastSavedScanSecRef = useRef<number>(0);

  // Clip Padding & Merge Window
  const [preRollSec, setPreRollSec] = useState<number>(preset.defaultPreRoll);
  const [postRollSec, setPostRollSec] = useState<number>(preset.defaultPostRoll);
  const [mergeWindowSec, setMergeWindowSec] = useState<number>(preset.mergeWindowSec);

  // Layer 1: Pass 1 Independent Medal-Label OCR + Alive-Player Guard
  const [medalLabelConfig, setMedalLabelConfig] = useState<MedalLabelOcrConfig>(() => {
    const saved = loadPresetCalibration(preset.id);
    return {
      enabled: true,
      roi: saved?.medalLabelRoi ? { ...saved.medalLabelRoi } : { ...preset.medalLabelRoi },
      minSimilarity: 0.72,
    };
  });
  const [medalLabelTesting, setMedalLabelTesting] = useState<boolean>(false);
  const [lastMedalLabelResult, setLastMedalLabelResult] = useState<MedalLabelFrameResult | null>(
    null
  );

  // Top-Right HP/Armor/Ammo Alive-Player / Spectator Guard ROI (draggable on canvas)
  const [topRightHpRoi, setTopRightHpRoi] = useState<NormalizedRect>(() => {
    const saved = loadPresetCalibration(preset.id);
    return saved?.topRightHpRoi ? { ...saved.topRightHpRoi } : { ...preset.topRightHpRoi };
  });

  // Layer 2: Kill-Feed Username OCR
  const [ocrConfig, setOcrConfig] = useState<OcrKillFeedConfig>(() => {
    const saved = loadPresetCalibration(preset.id);
    return {
      enabled: true,
      playerName: saved?.playerName || '',
      roi: saved?.killFeedRoi ? { ...saved.killFeedRoi } : { ...preset.killFeedRoi },
      minSimilarity: 0.72,
      detectDeaths: true,
    };
  });
  const [ocrTesting, setOcrTesting] = useState<boolean>(false);
  const [lastOcrResult, setLastOcrResult] = useState<OcrFrameResult | null>(null);

  // Layer 3: Round-End Banner OCR
  const [bannerConfig, setBannerConfig] = useState<BannerOcrConfig>(() => {
    const saved = loadPresetCalibration(preset.id);
    const savedBanner = saved?.roundBannerRoi ?? saved?.bannerRoi;
    return {
      enabled: true,
      roi: savedBanner ? { ...savedBanner } : { ...preset.roundBannerRoi },
      minSimilarity: 0.74,
    };
  });
  const [bannerTesting, setBannerTesting] = useState<boolean>(false);
  const [lastBannerResult, setLastBannerResult] = useState<BannerFrameResult | null>(null);

  // Layer 4: 0.05ms Defuse Alive-Pip 1vX Clutch Counter
  const [alivePipsConfig, setAlivePipsConfig] = useState<AlivePipsConfig>(() => {
    const saved = loadPresetCalibration(preset.id);
    return {
      enabled: true,
      left: saved?.leftAlivePips
        ? saved.leftAlivePips.map((p) => ({ ...p }))
        : preset.leftAlivePips.map((p) => ({ ...p })),
      right: saved?.rightAlivePips
        ? saved.rightAlivePips.map((p) => ({ ...p }))
        : preset.rightAlivePips.map((p) => ({ ...p })),
    };
  });
  const [liveAliveReading, setLiveAliveReading] = useState<AlivePipsReading | null>(null);

  // 1-Click Inspect Current Frame Debug Result
  const [inspectingFrame, setInspectingFrame] = useState<boolean>(false);
  const [frameDebugResult, setFrameDebugResult] = useState<FrameInspectDebugResult | null>(null);

  // Layer 5: Web Audio Action Peaks (waveform + confidence boost; standalone clips OFF by default)
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [createAudioOnlyClips, setCreateAudioOnlyClips] = useState<boolean>(false);
  const [audioSensitivity, setAudioSensitivity] = useState<number>(1.2);
  const [audioAnalysis, setAudioAnalysis] = useState<AudioAnalysisResult>(() =>
    buildEmptyAudioResult(0)
  );
  const [audioSkippedLargeVod, setAudioSkippedLargeVod] = useState<boolean>(false);

  // Long-Stream (3-4hr+ VOD) Scan Settings & Live Telemetry (default 1.2s for Critical Ops)
  const [scanSettings, setScanSettings] = useState<LongVodScanSettings>({
    sampleIntervalSec: 1.2,
    useChangeGate: true,
    rangeStartSec: 0,
    rangeEndSec: 0,
  });
  const [scanTelemetry, setScanTelemetry] = useState<ScanTelemetry | null>(null);

  // Interactive On-Canvas Draw-Box & Direct Draggable HUD Guides
  const [cropTarget, setCropTarget] = useState<CropTarget>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [hudGuideDrag, setHudGuideDrag] = useState<HudGuideDragState | null>(null);

  // Playback & Viewport State
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [showOverlay, setShowOverlay] = useState<boolean>(true);
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('16:9');
  const [facecamCorner, setFacecamCorner] = useState<FacecamCorner>('bottom-left');
  const [burnCaption, setBurnCaption] = useState<boolean>(false);
  const [loopSelectedClip, setLoopSelectedClip] = useState<boolean>(false);

  // Scan, Detections, Candidate Moments & Clips State
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [detectedEvents, setDetectedEvents] = useState<DetectedEvent[]>([]);
  const [candidateMoments, setCandidateMoments] = useState<CandidateMoment[]>([]);
  const [clips, setClips] = useState<HighlightClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [clipFilter, setClipFilter] = useState<'all' | EventCategory>('all');
  const [rightTab, setRightTab] = useState<RightPanelTab>('rules');
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Export & Guide State
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

  // Local Fast Engine State (optional, falls back to browser mode when offline)
  const [localEngineHealth, setLocalEngineHealth] = useState<LocalEngineHealth | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState<string>('');
  const localScanJobIdRef = useRef<string | null>(null);
  const localScanUnsubRef = useRef<(() => void) | null>(null);
  const uploadedVideoFileRef = useRef<File | null>(null);
  const uploadedServerPathRef = useRef<{ file: File; path: string } | null>(null);
  // Real on-disk path chosen through the Local Fast Engine's native picker.
  const uploadedDiskPathRef = useRef<string | null>(null);

  // DOM & Canvas Refs
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadedUrlRef = useRef<string | null>(null);
  const timeRef = useRef<number>(0);
  const scanAbortRef = useRef<boolean>(false);

  const activeVideoSrc =
    uploadedVideoUrl ||
    (localEngineHealth?.ok && youtubeUrl.trim()
      ? getYoutubeStreamUrl(youtubeUrl.trim())
      : null);
  const hasVideo = Boolean(activeVideoSrc);
  const canScan = hasVideo;

  const activeVodKey = useMemo(() => {
    if (uploadedVideoFileRef.current) return getVodKeyForFile(uploadedVideoFileRef.current);
    if (youtubeUrl.trim()) return getVodKeyForYouTube(youtubeUrl);
    return null;
  }, [uploadedVideoName, youtubeUrl]);

  // Auto-restore saved VOD memory when a file or YouTube URL is loaded
  useEffect(() => {
    if (!activeVodKey) {
      setRestoredClipCount(null);
      return;
    }
    const saved = loadVodMemory(activeVodKey);
    if (saved && (saved.clips.length > 0 || saved.detectedEvents.length > 0)) {
      const montageSet = new Set(saved.montageClipIds || []);
      const restoredClips = saved.clips.map((c) => ({
        ...c,
        inMontage: montageSet.size > 0 ? montageSet.has(c.id) : c.inMontage,
      }));
      setClips(restoredClips);
      setDetectedEvents(saved.detectedEvents || []);
      setSelectedClipId(restoredClips[0]?.id ?? null);
      setRestoredClipCount(restoredClips.length);
      setStatusMessage(`Restored ${restoredClips.length} saved clips.`);
    } else {
      setRestoredClipCount(null);
    }
  }, [activeVodKey]);

  // Auto-save VOD memory (debounced 600ms)
  useEffect(() => {
    if (!activeVodKey) return;
    if (clips.length === 0 && detectedEvents.length === 0) return;

    const timer = window.setTimeout(() => {
      const file = uploadedVideoFileRef.current;
      const entry: VodMemoryEntry = {
        id: activeVodKey,
        title: file?.name || youtubeUrl.trim() || activeVodKey,
        sourceType: file ? 'local' : 'youtube',
        sourceRef: file?.name || youtubeUrl.trim(),
        durationSec,
        usernameAliases: ocrConfig.playerName,
        clips,
        detectedEvents,
        montageClipIds: clips.filter((c) => c.inMontage).map((c) => c.id),
        lastScannedSec: Math.max(
          lastSavedScanSecRef.current,
          Math.round((scanProgress / 100) * durationSec),
        ),
        updatedAt: Date.now(),
      };
      saveVodMemory(entry);
      setRecentVods(listRecentVods());
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    activeVodKey,
    clips,
    detectedEvents,
    durationSec,
    ocrConfig.playerName,
    scanProgress,
    uploadedVideoName,
    youtubeUrl,
  ]);

  useEffect(() => {
    let active = true;
    checkHealth().then((health) => {
      if (active) setLocalEngineHealth(health);
    });
    return () => {
      active = false;
      localScanUnsubRef.current?.();
    };
  }, []);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? null,
    [clips, selectedClipId]
  );

  const montageClips = useMemo(() => clips.filter((c) => c.inMontage), [clips]);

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

  const audioPeakCount = useMemo(
    () =>
      audioEnabled && audioAnalysis.hasAudio
        ? detectAudioPeaks(audioAnalysis, { sensitivity: audioSensitivity }).length
        : 0,
    [audioAnalysis, audioEnabled, audioSensitivity]
  );

  // Downsample audio curve into ~84 vertical waveform bars for the Studio timeline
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

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (uploadedUrlRef.current) {
        URL.revokeObjectURL(uploadedUrlRef.current);
      }
    };
  }, []);

  // Load a video the Local Fast Engine picked from disk. We stream it back from
  // /media (Range/206) and hand the real path to /scan/start — no upload, no RAM hit.
  const loadDiskVideo = useCallback((picked: PickedLocalFile) => {
    if (uploadedUrlRef.current) {
      URL.revokeObjectURL(uploadedUrlRef.current);
      uploadedUrlRef.current = null;
    }
    scanAbortRef.current = true;
    setCropTarget(null);
    setLastOcrResult(null);
    setLastMedalLabelResult(null);
    setLastBannerResult(null);
    setFrameDebugResult(null);
    setLiveAliveReading(null);
    setScanTelemetry(null);
    setUploadedVideoUrl(getMediaUrl(picked.path));
    uploadedVideoFileRef.current = null;
    uploadedServerPathRef.current = null;
    uploadedDiskPathRef.current = picked.path;
    setUploadedVideoName(picked.name);
    setDetectedEvents([]);
    setCandidateMoments([]);
    setClips([]);
    setSelectedClipId(null);
    setLoopSelectedClip(false);
    setIsPlaying(true);
    setAudioAnalysis(buildEmptyAudioResult(30));
    setAudioSkippedLargeVod(true);
    const sizeGb = picked.size > 0 ? (picked.size / (1024 * 1024 * 1024)).toFixed(2) : '?';
    setStatusMessage(
      `Loaded ${picked.name} (${sizeGb} GB) from disk via Local Fast Engine — streaming with Range seeks. Click Scan Video.`
    );
  }, []);

  // Prefer the native OS picker (real path, zero-copy scan). Fall back to the
  // browser <input type="file"> when the engine is offline (web build).
  const openRecordingPicker = useCallback(async () => {
    if (localEngineHealth?.ok) {
      try {
        const picked = await pickLocalFile();
        if (picked) {
          loadDiskVideo(picked);
        } else {
          setStatusMessage('File selection cancelled.');
        }
        return;
      } catch (err) {
        setStatusMessage(
          `Native picker unavailable (${err instanceof Error ? err.message : 'unknown error'}); using browser file picker.`
        );
      }
    }
    uploadInputRef.current?.click();
  }, [localEngineHealth?.ok, loadDiskVideo]);

  // Wire navbar upload trigger
  useEffect(() => {
    externalUploadRef.current = () => {
      void openRecordingPicker();
    };
    return () => {
      externalUploadRef.current = null;
    };
  }, [externalUploadRef, openRecordingPicker]);

  useEffect(() => {
    if (autoTriggerUpload) {
      onConsumeAutoUpload();
      setTimeout(() => {
        void openRecordingPicker();
      }, 80);
    }
  }, [autoTriggerUpload, onConsumeAutoUpload, openRecordingPicker]);

  const ensureRawCanvas = useCallback(() => {
    if (!rawFrameCanvasRef.current) {
      rawFrameCanvasRef.current = document.createElement('canvas');
      rawFrameCanvasRef.current.width = 960;
      rawFrameCanvasRef.current.height = 540;
    }
    return rawFrameCanvasRef.current;
  }, []);

  const persistCurrentCalibration = useCallback(
    (
      nextOcr?: OcrKillFeedConfig,
      nextBanner?: BannerOcrConfig,
      nextMedalLabel?: MedalLabelOcrConfig,
      nextAlivePips?: AlivePipsConfig,
      nextTopRightHp?: NormalizedRect
    ) => {
      const ocr = nextOcr ?? ocrConfig;
      const banner = nextBanner ?? bannerConfig;
      const medalLabel = nextMedalLabel ?? medalLabelConfig;
      const pips = nextAlivePips ?? alivePipsConfig;
      const hpRoi = nextTopRightHp ?? topRightHpRoi;
      savePresetCalibration(preset, {
        playerName: ocr.playerName,
        killFeedRoi: ocr.roi,
        medalLabelRoi: medalLabel.roi,
        roundBannerRoi: banner.roi,
        bannerRoi: banner.roi,
        topRightHpRoi: hpRoi,
        leftAlivePips: pips.left,
        rightAlivePips: pips.right,
      });
    },
    [preset, ocrConfig, bannerConfig, medalLabelConfig, alivePipsConfig, topRightHpRoi]
  );

  // Load any local video File (from file picker, Studio dropzone, or HomeView dropzone)
  const loadVideoFile = useCallback(
    (file: File) => {
      if (uploadedUrlRef.current) {
        URL.revokeObjectURL(uploadedUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      uploadedUrlRef.current = url;
      scanAbortRef.current = true;
      setCropTarget(null);
      setLastOcrResult(null);
      setLastMedalLabelResult(null);
      setLastBannerResult(null);
      setFrameDebugResult(null);
      setLiveAliveReading(null);
      setScanTelemetry(null);
      setUploadedVideoUrl(url);
      uploadedVideoFileRef.current = file;
      uploadedServerPathRef.current = null;
      uploadedDiskPathRef.current = null;
      setUploadedVideoName(file.name);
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
          `Loaded ${file.name} (${sizeGb} GB VOD). Streaming directly from disk (~180 MB RAM) — click Scan Video to detect Critical Ops highlights.`
        );
      } else {
        setStatusMessage(
          `Loaded ${file.name}. Decoding audio locally... Align HUD Guides if needed, then click Scan Video.`
        );
        analyzeVideoAudioFile(file, 30).then((res) => {
          setAudioAnalysis(res);
          if (res.hasAudio) {
            const peaks = detectAudioPeaks(res, { sensitivity: audioSensitivity });
            setStatusMessage(
              `Loaded ${file.name} · Decoded audio (${peaks.length} action peaks). Click Scan Video to extract clips.`
            );
          } else {
            setStatusMessage(
              `Loaded ${file.name}. Verify HUD boxes or enter your username in Detector, then click Scan Video.`
            );
          }
        });
      }
    },
    [audioSensitivity]
  );

  // Auto-load a file passed from HomeView dropzone
  useEffect(() => {
    if (initialFile) {
      loadVideoFile(initialFile);
      onConsumeInitialFile?.();
    }
  }, [initialFile, loadVideoFile, onConsumeInitialFile]);

  const handleVideoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadVideoFile(file);
    e.target.value = '';
  };

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleStageDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(file.name))) {
      loadVideoFile(file);
    } else if (file) {
      setStatusMessage('Please drop a video recording (.mp4, .webm, or .mov).');
    }
  };

  // Composite either 16:9 or 9:16 onto target canvas
  const renderCompositeFrame = useCallback(
    (
      outCtx: CanvasRenderingContext2D,
      outW: number,
      outH: number,
      rawCanvas: HTMLCanvasElement,
      mode: AspectPreset,
      overlayEnabled: boolean,
      captionText: string,
      clipTags: string[] = [],
      clipSources: ClipSource[] = []
    ) => {
      outCtx.fillStyle = '#09090B';
      outCtx.fillRect(0, 0, outW, outH);

      const drawCaptionPillsRow = (
        centerX: number,
        rowY: number,
        maxWidth: number,
        tagsToDraw: string[],
        sourcesToDraw: ClipSource[],
        fontSize: number
      ) => {
        const items: { label: string; bg: string; border: string; text: string }[] = [];
        for (const tg of tagsToDraw.slice(0, 4)) {
          const c = getCanvasTagColors(tg);
          items.push({ label: tg, ...c });
        }
        for (const src of sourcesToDraw.slice(0, 3)) {
          items.push({
            label: CLIP_SOURCE_LABELS[src],
            bg: 'rgba(255, 255, 255, 0.06)',
            border: 'rgba(255, 255, 255, 0.2)',
            text: '#A1A1AA',
          });
        }
        if (items.length === 0) return;

        outCtx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
        const padX = Math.round(fontSize * 0.65);
        const pillH = Math.round(fontSize * 1.75);
        const gap = 6;
        const measured = items.map((it) => ({
          ...it,
          w: Math.ceil(outCtx.measureText(it.label).width) + padX * 2,
        }));

        const visible: typeof measured = [];
        let totalW = 0;
        for (const m of measured) {
          const nextW = totalW + (visible.length > 0 ? gap : 0) + m.w;
          if (nextW > maxWidth) break;
          visible.push(m);
          totalW = nextW;
        }
        if (visible.length === 0) return;

        let cursorX = centerX - totalW / 2;
        for (const p of visible) {
          outCtx.fillStyle = p.bg;
          outCtx.strokeStyle = p.border;
          outCtx.lineWidth = 1;
          outCtx.beginPath();
          outCtx.roundRect(cursorX, rowY, p.w, pillH, pillH / 2);
          outCtx.fill();
          outCtx.stroke();
          outCtx.fillStyle = p.text;
          outCtx.textAlign = 'center';
          outCtx.fillText(p.label, cursorX + p.w / 2, rowY + pillH * 0.7);
          cursorX += p.w + gap;
        }
        outCtx.textAlign = 'start';
      };

      if (mode === '16:9' || cropTarget !== null) {
        outCtx.drawImage(rawCanvas, 0, 0, outW, outH);
        if (overlayEnabled && cropTarget === null) {
          drawHudGuideOverlay(outCtx, outW, outH, {
            killFeedRoi: ocrConfig.enabled ? ocrConfig.roi : undefined,
            medalLabelRoi: medalLabelConfig.enabled ? medalLabelConfig.roi : undefined,
            roundBannerRoi: bannerConfig.enabled ? bannerConfig.roi : undefined,
            topRightHpRoi: medalLabelConfig.enabled ? topRightHpRoi : undefined,
            leftAlivePips: alivePipsConfig.enabled ? alivePipsConfig.left : undefined,
            rightAlivePips: alivePipsConfig.enabled ? alivePipsConfig.right : undefined,
            aliveReading: liveAliveReading,
          });
        }
        if (burnCaption && (captionText || clipTags.length > 0) && cropTarget === null) {
          const hasPills = clipTags.length > 0 || clipSources.length > 0;
          const boxH = Math.round(outH * (hasPills ? 0.145 : 0.105));
          const boxW = outW * 0.72;
          const boxX = (outW - boxW) / 2;
          const boxY = outH - boxH - 14;
          outCtx.fillStyle = 'rgba(9, 9, 11, 0.84)';
          outCtx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          outCtx.lineWidth = 1;
          outCtx.beginPath();
          outCtx.roundRect(boxX, boxY, boxW, boxH, 10);
          outCtx.fill();
          outCtx.stroke();

          if (hasPills) {
            const pillFont = Math.max(10, Math.round(outH * 0.02));
            drawCaptionPillsRow(
              outW * 0.5,
              boxY + 8,
              boxW - 24,
              clipTags,
              clipSources,
              pillFont
            );
          }

          if (captionText) {
            outCtx.fillStyle = '#FAFAFA';
            outCtx.font = `700 ${Math.round(outH * 0.042)}px "Bricolage Grotesque", sans-serif`;
            outCtx.textAlign = 'center';
            outCtx.fillText(
              captionText,
              outW * 0.5,
              hasPills ? boxY + boxH - 12 : boxY + boxH * 0.68
            );
            outCtx.textAlign = 'start';
          }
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

        const cw = rawCanvas.width * 0.28;
        const ch = rawCanvas.height * 0.32;
        const cx = facecamCorner.includes('right') ? rawCanvas.width - cw : 0;
        const cy = facecamCorner.includes('bottom') ? rawCanvas.height - ch : 0;
        outCtx.drawImage(rawCanvas, cx, cy, cw, ch, vx, 0, vW, camH);

        const cropW = rawCanvas.height * (vW / gameH);
        const cropX = Math.max(0, (rawCanvas.width - cropW) / 2);
        outCtx.drawImage(rawCanvas, cropX, 0, cropW, rawCanvas.height, vx, camH, vW, gameH);

        outCtx.fillStyle = '#FF5420';
        outCtx.fillRect(vx, camH - 1, vW, 2);
      }

      if (burnCaption && (captionText || clipTags.length > 0)) {
        const hasPills = clipTags.length > 0;
        const capH = hasPills ? 50 : 28;
        const capY =
          mode === '9:16-split'
            ? Math.round(vH * 0.35) - Math.round(capH / 2)
            : Math.round(vH * 0.78);
        outCtx.fillStyle = 'rgba(9, 9, 11, 0.88)';
        outCtx.fillRect(vx + 10, capY, vW - 20, capH);
        if (hasPills) {
          drawCaptionPillsRow(
            vx + vW / 2,
            capY + 5,
            vW - 30,
            clipTags.slice(0, 2),
            clipSources.slice(0, 1),
            Math.max(9, Math.round(vW * 0.036))
          );
        }
        if (captionText) {
          outCtx.fillStyle = '#FAFAFA';
          outCtx.font = `700 ${Math.max(11, Math.round(vW * 0.058))}px "Bricolage Grotesque", sans-serif`;
          outCtx.textAlign = 'center';
          outCtx.fillText(
            captionText.slice(0, 32),
            vx + vW / 2,
            hasPills ? capY + capH - 8 : capY + 18
          );
          outCtx.textAlign = 'start';
        }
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
      facecamCorner,
      liveAliveReading,
      medalLabelConfig.enabled,
      medalLabelConfig.roi,
      ocrConfig.enabled,
      ocrConfig.roi,
      topRightHpRoi,
    ]
  );

  // Get native full-resolution video element for OCR / Alive Pips
  const getHighResFrameSource = useCallback((): HTMLVideoElement | null => {
    if (videoRef.current && videoRef.current.videoWidth > 0) {
      return videoRef.current;
    }
    return null;
  }, []);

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
          `OCR matched ${hit.category?.toUpperCase()} (${Math.round(hit.similarity * 100)}%) in ${
            result.durationMs
          }ms: "${hit.rawText}"`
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
      const aliveGuard = inspectAlivePlayerHudGuard(src, topRightHpRoi);
      const result = await runMedalLabelOcrOnFrame(
        src,
        medalLabelConfig.roi,
        medalLabelConfig.minSimilarity,
        true,
        undefined,
        true,
        aliveGuard,
        topRightHpRoi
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
        `Defuse Alive Pips: ${reading.leftAlive}v${reading.rightAlive} — CLUTCH ${reading.clutchContext} active (merge window auto-expanded to 32s).`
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

  // 1-Click "Inspect Current Frame" OCR Debug Runner (All 5 Layers)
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
      const playerAliveGuard = inspectAlivePlayerHudGuard(src, topRightHpRoi);
      const alivePips = inspectDefuseAlivePips(src, alivePipsConfig.left, alivePipsConfig.right);
      setLiveAliveReading(alivePips);

      const medal = await runMedalLabelOcrOnFrame(
        src,
        medalLabelConfig.roi,
        medalLabelConfig.minSimilarity,
        true,
        undefined,
        true,
        playerAliveGuard,
        topRightHpRoi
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
      const kfSummary = killFeed.lines.map((l) => l.rawText).slice(0, 2).join(' / ') || '—';
      const pipsSummary = alivePips.clutchContext
        ? `${alivePips.leftAlive}v${alivePips.rightAlive} (${alivePips.clutchContext} Clutch)`
        : `${alivePips.leftAlive}v${alivePips.rightAlive}`;

      setStatusMessage(
        `Medal: ${medalSummary} | Banner: ${bannerSummary} | Kill-Feed: "${kfSummary}" | Alive Pips: ${pipsSummary}`
      );
    } catch {
      setStatusMessage('Inspect Current Frame encountered an OCR error. Check that the video is loaded.');
    } finally {
      setInspectingFrame(false);
    }
  };

  // Toggle "Create Audio-Only Clips" and re-cluster existing events immediately
  const handleToggleCreateAudioOnlyClips = (nextVal: boolean) => {
    setCreateAudioOnlyClips(nextVal);
    if (detectedEvents.length > 0) {
      const nextClips = clusterEventsIntoClips(detectedEvents, {
        gameId: preset.id,
        gameName: preset.name,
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

  // Full-Video & 3-4hr+ Stream Local Scanner (Critical Ops 4-layer OCR/HSV + Audio boost)
  const runFullScan = useCallback(async () => {
    if (isScanning) {
      if (localScanJobIdRef.current) {
        const jobId = localScanJobIdRef.current;
        localScanJobIdRef.current = null;
        localScanUnsubRef.current?.();
        localScanUnsubRef.current = null;
        try {
          const partialClips = await stopScan(jobId);
          if (partialClips.length > 0) {
            setClips(partialClips);
            setSelectedClipId((prev) => prev || partialClips[0].id);
          }
          setStatusMessage(`Local Fast Engine scan stopped (${partialClips.length} clips).`);
        } catch (err) {
          setStatusMessage(err instanceof Error ? err.message : 'Failed to stop local scan.');
        } finally {
          setIsScanning(false);
        }
        return;
      }
      scanAbortRef.current = true;
      return;
    }

    const trimmedYoutubeUrl = youtubeUrl.trim();
    if (localEngineHealth?.ok && (trimmedYoutubeUrl || hasVideo)) {
      setCropTarget(null);
      setIsScanning(true);
      setScanProgress(0);
      setIsPlaying(false);
      setDetectedEvents([]);
      setClips([]);
      setStatusMessage(
        trimmedYoutubeUrl
          ? 'Starting Local Fast Engine YouTube VOD scan...'
          : 'Starting Local Fast Engine scan...'
      );

      const usernameAliases = ocrConfig.playerName
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      try {
        let resolvedSource = trimmedYoutubeUrl;
        if (!resolvedSource) {
          const diskPath = uploadedDiskPathRef.current;
          if (diskPath) {
            resolvedSource = diskPath;
          } else {
            const file = uploadedVideoFileRef.current;
            if (!file) {
              throw new Error('No local video file loaded.');
            }
            if (uploadedServerPathRef.current?.file === file) {
              resolvedSource = uploadedServerPathRef.current.path;
            } else {
              setStatusMessage('Uploading video to Local Fast Engine...');
              resolvedSource = await uploadLocalFile(file);
              uploadedServerPathRef.current = { file, path: resolvedSource };
              setStatusMessage('Starting Local Fast Engine scan...');
            }
          }
        }

        const { jobId } = await startScan({
          sourceType: trimmedYoutubeUrl ? 'youtube' : 'local',
          source: resolvedSource,
          usernameAliases,
          rois: {
            killFeedRoi: ocrConfig.roi,
            medalLabelRoi: medalLabelConfig.roi,
            roundBannerRoi: bannerConfig.roi,
            topRightHpRoi,
            leftAlivePips: alivePipsConfig.left,
            rightAlivePips: alivePipsConfig.right,
          },
          rangeStartSec: scanSettings.rangeStartSec > 0 ? scanSettings.rangeStartSec : undefined,
          rangeEndSec:
            scanSettings.rangeEndSec > 0 && scanSettings.rangeEndSec < durationSec
              ? scanSettings.rangeEndSec
              : undefined,
        });

        localScanJobIdRef.current = jobId;
        localScanUnsubRef.current = subscribeScanEvents(jobId, {
          onProgress: (p) => {
            const pct = p.progress <= 1 ? p.progress * 100 : p.progress;
            setScanProgress(Math.min(100, Math.max(0, Math.round(pct))));
            if (p.message) setStatusMessage(p.message);
          },
          onEvent: (ev) => {
            setDetectedEvents((prev) => [...prev, ev]);
          },
          onClips: (incomingClips) => {
            setClips(incomingClips);
            if (incomingClips.length > 0) {
              setSelectedClipId((prev) => prev || incomingClips[0].id);
            }
          },
          onDone: (finalClips) => {
            if (finalClips && finalClips.length > 0) {
              setClips(finalClips);
              setSelectedClipId((prev) => prev || finalClips[0].id);
            }
            localScanJobIdRef.current = null;
            localScanUnsubRef.current = null;
            setScanProgress(100);
            setIsScanning(false);
            setStatusMessage('Local Fast Engine scan complete.');
          },
          onError: (errMsg) => {
            localScanJobIdRef.current = null;
            localScanUnsubRef.current = null;
            setIsScanning(false);
            setStatusMessage(`Local Fast Engine error: ${errMsg}`);
          },
        });
      } catch (err) {
        localScanJobIdRef.current = null;
        setIsScanning(false);
        setStatusMessage(
          err instanceof Error ? err.message : 'Failed to start Local Fast Engine scan.'
        );
      }
      return;
    }

    const video = videoRef.current;
    if (!video || !uploadedVideoUrl || durationSec <= 0) {
      setStatusMessage('Drop or upload a Critical Ops recording first before scanning.');
      return;
    }

    const medalLabelActive = medalLabelConfig.enabled;
    const ocrActive = ocrConfig.enabled && ocrConfig.playerName.trim().length >= 2;
    const bannerActive = bannerConfig.enabled;
    const audioActive = audioEnabled && audioAnalysis.hasAudio && !audioSkippedLargeVod;

    if (
      !medalLabelActive &&
      !ocrActive &&
      !bannerActive &&
      !(audioActive && createAudioOnlyClips)
    ) {
      setStatusMessage(
        'Enable Medal-Label OCR, Kill-Feed OCR (with username), or Round Banner OCR in Detector before scanning.'
      );
      return;
    }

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
    const stepSec = Math.max(0.5, scanSettings.sampleIntervalSec);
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
      `Scanning ${formatTimecode(rangeStart)} → ${formatTimecode(rangeEnd)} every ${stepSec}s (${
        [
          medalLabelActive ? 'Medal-Label OCR' : '',
          ocrActive ? 'Kill-Feed OCR' : '',
          bannerActive ? 'Round Banner OCR' : '',
          alivePipsConfig.enabled ? '1vX Clutch Pips' : '',
        ]
          .filter(Boolean)
          .join(' + ') || 'Critical Ops Detectors'
      })...`
    );

    const foundEvents: DetectedEvent[] = [];
    const killFeedCooldown = createKillFeedCooldownState();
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
        gameId: preset.id,
        gameName: preset.name,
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

    const seekVideoTo = (vid: HTMLVideoElement, sec: number) =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          vid.removeEventListener('seeked', finish);
          resolve();
        };
        vid.addEventListener('seeked', finish, { once: true });
        setTimeout(finish, 900);
        vid.currentTime = Math.min(durationSec - 0.05, Math.max(0, sec));
      });

    const processFrameAt = async (t: number, ocrSource: HTMLVideoElement) => {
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

      // Layer 1: Pass 1 Independent Medal-Label OCR + 0.05ms Alive-Player / Spectator Guard
      if (medalLabelActive) {
        const aliveGuard = inspectAlivePlayerHudGuard(ocrSource, topRightHpRoi);
        if (!aliveGuard.isAlive) {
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
                aliveGuard,
                topRightHpRoi
              );

              if (medalRes.tag && medalRes.category && medalRes.displayTag) {
                const prevTagT = lastMedalHitByTag[medalRes.tag] ?? -999;
                if (t - prevTagT >= 2.2) {
                  lastMedalHitByTag[medalRes.tag] = t;
                  medalRefinements++;

                  const clutchContext = readAlivePipsOnce();
                  if (clutchContext) clutchEventsFound++;

                  // Fuse with any unpaired Kill-Feed kill/headshot event within 3.2s
                  let nearbyKfIdx = -1;
                  for (let k = foundEvents.length - 1; k >= 0; k--) {
                    const ev = foundEvents[k];
                    if (
                      ev.source === 'ocr' &&
                      ev.category !== 'death' &&
                      !ev.fusedSources?.includes('medal_ocr') &&
                      Math.abs(ev.timestampSec - t) <= 3.2
                    ) {
                      nearbyKfIdx = k;
                      break;
                    }
                  }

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

      // Layer 2: Change-Gated Kill-Feed Username OCR (parallel + 2.5s fusion with Medal OCR)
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
              if (
                shouldEmitKillFeedLine(
                  killFeedCooldown,
                  t,
                  line.category,
                  line.victimName ?? ''
                )
              ) {
                let clutchContext: string | undefined;
                if (line.category === 'kill' || line.category === 'headshot') {
                  clutchContext = readAlivePipsOnce();
                  if (clutchContext) clutchEventsFound++;
                }

                if (line.category === 'kill' || line.category === 'headshot') {
                  let nearbyMedalIdx = -1;
                  for (let m = foundEvents.length - 1; m >= 0; m--) {
                    const ev = foundEvents[m];
                    if (
                      ev.source === 'medal_ocr' &&
                      !ev.fusedSources?.includes('killfeed') &&
                      Math.abs(ev.timestampSec - t) <= 3.2
                    ) {
                      nearbyMedalIdx = m;
                      break;
                    }
                  }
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

      // Layer 3: Critical Ops Round-End Banner OCR (8s cooldown)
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

    const origTime = video.currentTime;
    video.pause();

    for (let i = 0; i <= totalSteps; i++) {
      if (scanAbortRef.current) break;
      const t = Math.min(rangeEnd - 0.05, rangeStart + i * stepSec);
      await seekVideoTo(video, t);
      await processFrameAt(t, video);

      if (i % 2 === 0 || i === totalSteps) {
        updateTelemetry(i, t);
      }
    }

    video.currentTime = origTime;

    const candidates = buildCandidateMoments(foundEvents);
    const generatedClips = clusterEventsIntoClips(foundEvents, {
      gameId: preset.id,
      gameName: preset.name,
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
        `${scanAbortRef.current ? 'Stopped early' : 'Scan complete'}: ${medalCount} Medal OCR · ${kfCount} Kill-Feed · ${clutchEventsFound} 1vX Clutch · ${bannerCount} Round Wins · ${audioCount} Audio (${ocrRuns} OCR, ${ocrSkippedByGate} skipped) → ${generatedClips.length} clip${
          generatedClips.length === 1 ? '' : 's'
        }.`
      );
    } else {
      setStatusMessage(
        `No kills or round banners matched (${ocrRuns} OCR, ${bannerOcrRuns} Banner, ${ocrSkippedByGate} skipped). Pause on a kill/win frame and click Inspect Current Frame in Detector.`
      );
    }
  }, [
    isScanning,
    uploadedVideoUrl,
    durationSec,
    medalLabelConfig,
    ocrConfig,
    bannerConfig,
    alivePipsConfig,
    topRightHpRoi,
    audioEnabled,
    createAudioOnlyClips,
    audioAnalysis,
    audioSkippedLargeVod,
    audioSensitivity,
    scanSettings,
    preset.id,
    preset.name,
    preRollSec,
    postRollSec,
    mergeWindowSec,
    scanProgress,
  ]);

  // Main 60fps Playback & Live HUD Guide Render Loop (only runs when video is loaded)
  useEffect(() => {
    if (!hasVideo || isScanning || isExporting) return;

    const raw = ensureRawCanvas();
    let rafId = 0;
    let frameTick = 0;

    const loop = () => {
      const video = videoRef.current;
      if (video) {
        if (isPlaying && !cropTarget && video.paused && video.readyState >= 2) {
          video.play().catch(() => {});
        } else if ((!isPlaying || cropTarget) && !video.paused) {
          video.pause();
        }
        let t = video.currentTime || 0;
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

        frameTick++;
        if (frameTick % 4 === 0 || !isPlaying) {
          if (alivePipsConfig.enabled && (showOverlay || rightTab === 'rules') && video.videoWidth > 0) {
            setLiveAliveReading(
              inspectDefuseAlivePips(video, alivePipsConfig.left, alivePipsConfig.right)
            );
          }
          setCurrentTime(t);
        }

        const out = displayCanvasRef.current;
        const outCtx = out?.getContext('2d');
        if (out && outCtx && video.readyState >= 2) {
          renderCompositeFrame(
            outCtx,
            out.width,
            out.height,
            raw,
            aspectPreset,
            showOverlay,
            selectedClip?.caption ?? '',
            selectedClip?.tags ?? [],
            selectedClip?.sources ?? []
          );
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [
    hasVideo,
    isScanning,
    isExporting,
    cropTarget,
    isPlaying,
    loopSelectedClip,
    selectedClip,
    aspectPreset,
    showOverlay,
    rightTab,
    alivePipsConfig,
    ensureRawCanvas,
    renderCompositeFrame,
  ]);

  const seekToTime = (sec: number) => {
    if (!hasVideo) return;
    const clamped = Math.max(0, Math.min(durationSec, sec));
    timeRef.current = clamped;
    setCurrentTime(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  // Update Kill-Feed OCR settings & persist to localStorage
  const handleChangeOcrConfig = useCallback(
    (patch: Partial<OcrKillFeedConfig>) => {
      setOcrConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(next, bannerConfig, medalLabelConfig, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, bannerConfig, medalLabelConfig, alivePipsConfig]
  );

  // Update Medal-Label OCR settings & persist to localStorage
  const handleChangeMedalLabelConfig = useCallback(
    (patch: Partial<MedalLabelOcrConfig>) => {
      setMedalLabelConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(ocrConfig, bannerConfig, next, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, ocrConfig, bannerConfig, alivePipsConfig]
  );

  // Update Round-End Banner OCR settings & persist to localStorage
  const handleChangeBannerConfig = useCallback(
    (patch: Partial<BannerOcrConfig>) => {
      setBannerConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(ocrConfig, next, medalLabelConfig, alivePipsConfig);
        return next;
      });
    },
    [persistCurrentCalibration, ocrConfig, medalLabelConfig, alivePipsConfig]
  );

  // Update Defuse Alive-Pips coordinates/enabled & persist to localStorage
  const handleChangeAlivePipsConfig = useCallback(
    (patch: Partial<AlivePipsConfig>) => {
      setAlivePipsConfig((prev) => {
        const next = { ...prev, ...patch };
        persistCurrentCalibration(ocrConfig, bannerConfig, medalLabelConfig, next);
        return next;
      });
    },
    [persistCurrentCalibration, ocrConfig, bannerConfig, medalLabelConfig]
  );

  // Start On-Canvas Draw-Box Mode for Kill-Feed OCR ROI
  const handleStartKillFeedCrop = () => {
    if (!hasVideo) return;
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
      'Kill-Feed OCR crop active: drag a box covering the top-right kill-feed rows on your video.'
    );
  };

  // Start On-Canvas Draw-Box Mode for Medal-Label OCR ROI
  const handleStartMedalLabelCrop = () => {
    if (!hasVideo) return;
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
      'Medal-Label OCR crop active: drag a tight box around the white text under the medal (HEADSHOT / DOUBLE KILL / ACE).'
    );
  };

  // Start On-Canvas Draw-Box Mode for Round-End Banner OCR ROI
  const handleStartBannerCrop = () => {
    if (!hasVideo) return;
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
      'Round Banner OCR crop active: drag a horizontal strip over the COALITION WIN / THE BREACH WIN bar.'
    );
  };

  // Complete a dragged ROI box on the canvas
  const finalizeCanvasCrop = (rect: NormalizedRect) => {
    if (!cropTarget) return;
    if (rect.w < 0.008 || rect.h < 0.008) {
      setStatusMessage('Selection was too small—drag a slightly wider box on the canvas.');
      return;
    }

    const cleanRoi: NormalizedRect = {
      x: Number(rect.x.toFixed(4)),
      y: Number(rect.y.toFixed(4)),
      w: Number(rect.w.toFixed(4)),
      h: Number(rect.h.toFixed(4)),
    };

    if (cropTarget.type === 'killfeed') {
      handleChangeOcrConfig({ roi: cleanRoi, enabled: true });
      setStatusMessage(
        `Updated Kill-Feed OCR box (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Auto-saved locally.`
      );
    } else if (cropTarget.type === 'medallabel') {
      handleChangeMedalLabelConfig({ roi: cleanRoi, enabled: true });
      setStatusMessage(
        `Updated Medal-Label OCR box (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Auto-saved locally.`
      );
    } else if (cropTarget.type === 'banner') {
      handleChangeBannerConfig({ roi: cleanRoi, enabled: true });
      setStatusMessage(
        `Updated Round Banner OCR strip (${Math.round(cleanRoi.w * 100)}% × ${Math.round(
          cleanRoi.h * 100
        )}%). Auto-saved locally.`
      );
    }

    setCropTarget(null);
    setDragStart(null);
    setDragCurrent(null);
  };

  // Export / Import / Reset Critical Ops ROI Calibration Pack
  const handleExportCalibrationPack = () => {
    const pack = buildCalibrationPack(preset, {
      playerName: ocrConfig.playerName,
      killFeedRoi: ocrConfig.roi,
      medalLabelRoi: medalLabelConfig.roi,
      roundBannerRoi: bannerConfig.roi,
      bannerRoi: bannerConfig.roi,
      topRightHpRoi,
      leftAlivePips: alivePipsConfig.left,
      rightAlivePips: alivePipsConfig.right,
    });
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flareclip-critical-ops-rois.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatusMessage('Exported Critical Ops HUD ROI calibration pack (.json).');
  };

  const handleImportCalibrationPack = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = reader.result as string;
      const { pack, error } = parseImportedCalibrationPack(text, preset.id);
      if (error || !pack) {
        setStatusMessage(error ?? 'Invalid calibration pack file.');
        return;
      }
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
      const nextTopRightHp = pack.topRightHpRoi ? { ...pack.topRightHpRoi } : topRightHpRoi;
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
      setTopRightHpRoi(nextTopRightHp);
      setAlivePipsConfig(nextPips);
      persistCurrentCalibration(nextOcr, nextBanner, nextMedalLabel, nextPips, nextTopRightHp);
      setStatusMessage(`Imported Critical Ops HUD calibration from "${file.name}".`);
    };
    reader.readAsText(file);
  };

  const handleResetPresetCalibration = () => {
    clearPresetCalibration(preset.id);
    setOcrConfig((prev) => ({
      ...prev,
      roi: { ...preset.killFeedRoi },
    }));
    setMedalLabelConfig((prev) => ({
      ...prev,
      roi: { ...preset.medalLabelRoi },
    }));
    setBannerConfig((prev) => ({
      ...prev,
      roi: { ...preset.roundBannerRoi },
    }));
    setTopRightHpRoi({ ...preset.topRightHpRoi });
    setAlivePipsConfig((prev) => ({
      ...prev,
      left: preset.leftAlivePips.map((p) => ({ ...p })),
      right: preset.rightAlivePips.map((p) => ({ ...p })),
    }));
    setCropTarget(null);
    setStatusMessage(
      'Reset Critical Ops Renewed ROIs to default Kill-Feed, Medal-Label, Round Banner, Alive HP Guard, and Alive-Pips coordinates.'
    );
  };

  // Canvas Pointer Handlers for Draw-Box Mode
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

  // Direct On-Canvas Draggable HUD Guides (move / resize all HUD boxes & auto-save to localStorage)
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
        : kind === 'topRightHp'
        ? { ...topRightHpRoi }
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
    } else if (hudGuideDrag.kind === 'topRightHp') {
      setTopRightHpRoi(nextRect);
    } else {
      setBannerConfig((prev) => ({ ...prev, roi: nextRect }));
    }
  };

  const handleHudGuidePointerUp = () => {
    if (!hudGuideDrag) return;
    persistCurrentCalibration(
      ocrConfig,
      bannerConfig,
      medalLabelConfig,
      alivePipsConfig,
      topRightHpRoi
    );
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
    setClips((prev) => prev.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c)));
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
    const video = videoRef.current;
    if (segments.length === 0 || isExporting || !video) return;
    if (typeof MediaRecorder === 'undefined') {
      setStatusMessage('MediaRecorder is unavailable in this browser.');
      return;
    }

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
          aspectPreset,
          false,
          seg.caption,
          seg.tags,
          seg.sources
        );
        const prog = (renderedSoFar + (video.currentTime - seg.startSec)) / totalRenderSec;
        setExportProgress(Math.min(99, Math.round(prog * 100)));
        await new Promise((r) => setTimeout(r, 33));
      }
      video.pause();
      renderedSoFar += segDuration;
    }

    recorder.stop();
    await donePromise;
    setIsExporting(false);
    setExportProgress(100);
    setStatusMessage(
      `Exported ${filenameBase}.webm (${isVertical ? '9:16 Vertical' : '16:9 Landscape'}).`
    );
  };

  const handleNativeExport = async (
    segments: HighlightClip[],
    mode: 'clips' | 'montage',
    filename: string
  ) => {
    if (!localEngineHealth?.ok || segments.length === 0 || isExporting) return;
    const trimmedYoutubeUrl = youtubeUrl.trim();
    const sourceType: 'local' | 'youtube' = trimmedYoutubeUrl ? 'youtube' : 'local';
    let source = trimmedYoutubeUrl;
    if (!source) {
      const diskPath = uploadedDiskPathRef.current;
      if (diskPath) {
        source = diskPath;
      } else {
        const file = uploadedVideoFileRef.current;
        if (!file) {
          setStatusMessage('Load a local video or paste a YouTube URL before exporting.');
          return;
        }
        if (uploadedServerPathRef.current?.file === file) {
          source = uploadedServerPathRef.current.path;
        } else {
          setIsExporting(true);
          setStatusMessage('Uploading video to Local Fast Engine...');
          try {
            source = await uploadLocalFile(file);
            uploadedServerPathRef.current = { file, path: source };
          } catch (err) {
            setIsExporting(false);
            setStatusMessage(err instanceof Error ? err.message : 'Failed to upload video.');
            return;
          }
        }
      }
    }
    setIsExporting(true);
    setExportProgress(10);
    setStatusMessage(`Exporting 1080p60 native ${mode === 'montage' ? 'montage' : 'clip'}...`);
    try {
      const res = await exportClips({
        sourceType,
        source,
        mode,
        aspectPreset: segments[0].aspectPreset,
        clips: segments.map((c) => ({
          id: c.id,
          title: c.title,
          startSec: c.startSec,
          endSec: c.endSec,
          aspectPreset: c.aspectPreset,
        })),
        filename,
      });
      setExportProgress(100);
      setStatusMessage(
        res.paths?.length
          ? `1080p60 Native Export saved: ${res.paths.join(', ')}`
          : '1080p60 Native Export complete.'
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : '1080p60 Native Export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  // Export structured CandidateMoment JSON manifest
  const exportDetectionManifestJson = () => {
    const payload = {
      generator:
        'FlareClip Critical Ops Detector (Medal-Label OCR + Alive Guard + Kill-Feed OCR + Round Banner OCR + Defuse Alive-Pip Clutch)',
      preset: preset.name,
      source: uploadedVideoName,
      durationSec,
      ocrConfig,
      medalLabelConfig,
      bannerConfig,
      topRightHpRoi,
      alivePipsConfig,
      audioConfig: {
        enabled: audioEnabled,
        createAudioOnlyClips,
        sensitivitySigma: audioSensitivity,
        hasAudio: audioAnalysis.hasAudio,
        peakCount: audioPeakCount,
      },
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
    a.download = `flareclip-critical-ops-detections.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatusMessage(
      'Downloaded Critical Ops detection manifest with candidate moments (.json).'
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
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,video/*"
        className="hidden"
        onChange={handleVideoFileChange}
      />
      {activeVideoSrc && (
        <video
          ref={videoRef}
          src={activeVideoSrc}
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
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <span className="font-display text-sm font-semibold text-white whitespace-nowrap">
              Critical Ops <span className="text-zinc-500">·</span>{' '}
              <span className="text-zinc-300 font-normal">Renewed HUD</span>
            </span>

            <span className="hidden sm:inline-block h-4 w-px bg-white/[0.1]" />

            <span className="truncate max-w-[260px] font-mono text-xs text-zinc-400">
              {uploadedVideoName ? uploadedVideoName : 'No video loaded'}
            </span>

            <button
              type="button"
              onClick={() => { void openRecordingPicker(); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              {hasVideo ? 'Change Video' : 'Upload Video'}
            </button>

            {localEngineHealth?.ok && (
              <>
                <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#09090B] px-2.5 py-1">
                  <Link2 className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="text"
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    placeholder="Paste YouTube URL"
                    className="w-44 bg-transparent text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none"
                  />
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Local Fast Engine
                </span>
              </>
            )}

            {restoredClipCount !== null && restoredClipCount > 0 && activeVodKey && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#FF5420]/30 bg-[#FF5420]/10 px-2.5 py-1 text-[11px] font-medium text-[#FF6B3D] whitespace-nowrap shrink-0">
                <span>Restored {restoredClipCount} saved clips</span>
                <button
                  type="button"
                  onClick={() => {
                    setRestoredClipCount(null);
                    runFullScan();
                  }}
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF5420]/20 hover:bg-[#FF5420]/35 text-white cursor-pointer"
                >
                  Re-scan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deleteVodMemory(activeVodKey);
                    setRecentVods(listRecentVods());
                    setRestoredClipCount(null);
                    setClips([]);
                    setDetectedEvents([]);
                    setSelectedClipId(null);
                  }}
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer"
                >
                  Forget
                </button>
              </div>
            )}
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
              disabled={!hasVideo}
              onClick={() => setShowOverlay((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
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
              disabled={!canScan || isExporting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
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
          {(cropTarget || statusMessage || isScanning || isExporting) && (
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
                    ? 'Drag a rectangle over the Critical Ops top-right Kill-Feed rows.'
                    : isMedalLabelCrop
                    ? 'Drag a tight box around the white Medal Label text (HEADSHOT / DOUBLE KILL / ACE).'
                    : isBannerCrop
                    ? 'Drag a horizontal strip over the COALITION WIN / THE BREACH WIN round banner.'
                    : isScanning && scanTelemetry
                    ? `Scanning ${formatTimecode(scanTelemetry.currentScanSec)} · ${scanTelemetry.ocrRuns} OCR · ${scanTelemetry.bannerOcrRuns} Banner · ${scanTelemetry.clutchEventsFound} Clutch (${scanTelemetry.ocrSkippedByGate} skipped) · ${clips.length} clips · ETA ${formatTimecode(scanTelemetry.etaSec)}`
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
                    Cancel Draw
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

          {/* Canvas Player Stage OR Clean Upload Dropzone */}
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
                    disabled={!hasVideo || cropTarget !== null}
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

              {aspectPreset === '9:16-split' && hasVideo && !cropTarget && (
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
                {hasVideo
                  ? `${formatTimecode(currentTime)} / ${formatTimecode(durationSec)}`
                  : '00:00.0 / 00:00.0'}
              </div>
            </div>

            {/* 16:9 Stage: Clean Drag-and-Drop Upload Dropzone when empty, Live Canvas + HUD Guides when loaded */}
            {!hasVideo ? (
              <div
                onDragOver={handleStageDragOver}
                onDragLeave={handleStageDragLeave}
                onDrop={handleStageDrop}
                onClick={() => { void openRecordingPicker(); }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void openRecordingPicker();
                  }
                }}
                className={`relative flex aspect-video w-full flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                  isDraggingFile
                    ? 'border-[#FF5420] bg-[#FF5420]/10'
                    : 'border-white/[0.14] bg-[#09090B] hover:border-white/30'
                }`}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.1] bg-[#111115] text-[#FF5420]">
                  <Upload className="h-5 w-5" />
                </div>
                <h2 className="mt-4 font-display text-lg font-bold tracking-tight text-white">
                  Drop your Critical Ops recording (.mp4 / .webm / .mov) to start scanning
                </h2>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-zinc-400">
                  100% local in-browser processing. Streams 480p–1080p matches and 3–4hr+ VODs
                  directly from disk with zero cloud uploads.
                </p>
                <span className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#FF6B3D]">
                  <Upload className="h-3.5 w-3.5" />
                  Select Recording
                </span>
              </div>
            ) : (
              <div
                data-hud-stage
                onDragOver={handleStageDragOver}
                onDragLeave={handleStageDragLeave}
                onDrop={handleStageDrop}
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

                      {medalLabelConfig.enabled && (
                        <div
                          onPointerDown={(e) => startHudGuideDrag(e, 'topRightHp', 'move')}
                          onPointerMove={handleHudGuidePointerMove}
                          onPointerUp={handleHudGuidePointerUp}
                          title="Drag to align Top-Right HP/Armor/Ammo Alive Guard box (auto-saves)"
                          className="pointer-events-auto absolute cursor-move hover:bg-violet-400/10"
                          style={{
                            left: `${topRightHpRoi.x * 100}%`,
                            top: `${topRightHpRoi.y * 100}%`,
                            width: `${topRightHpRoi.w * 100}%`,
                            height: `${topRightHpRoi.h * 100}%`,
                          }}
                        >
                          <div
                            onPointerDown={(e) => startHudGuideDrag(e, 'topRightHp', 'resize')}
                            onPointerMove={handleHudGuidePointerMove}
                            onPointerUp={handleHudGuidePointerUp}
                            title="Drag corner to resize Alive HP Guard box"
                            className="absolute -right-1 -bottom-1 h-2.5 w-2.5 cursor-nwse-resize rounded-xs bg-violet-400"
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
                          {Math.round(activeDragRect.w * 100)}% ×{' '}
                          {Math.round(activeDragRect.h * 100)}%
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Playback, Audio Energy Waveform & Multi-Signal Timeline */}
            <div className="mt-4 space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!hasVideo || cropTarget !== null}
                  onClick={() => setIsPlaying((p) => !p)}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.04] text-white transition-colors hover:bg-white/[0.1] disabled:opacity-40 shrink-0 cursor-pointer"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>

                <button
                  type="button"
                  disabled={!hasVideo || !selectedClip}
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
                    className={`relative h-9 w-full overflow-hidden rounded-md border border-white/[0.08] bg-[#09090B] ${
                      hasVideo ? 'cursor-pointer' : 'opacity-60'
                    }`}
                    onClick={(e) => {
                      if (!hasVideo || durationSec <= 0) return;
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
                    {selectedClip && durationSec > 0 && (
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
                    {durationSec > 0 && (
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 left-0 bg-white/[0.07]"
                        style={{
                          width: `${(currentTime / Math.max(0.1, durationSec)) * 100}%`,
                        }}
                      />
                    )}

                    {/* Multi-Signal Event Markers */}
                    {durationSec > 0 &&
                      detectedEvents.map((ev) => (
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
                    {durationSec > 0 && (
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white"
                        style={{
                          left: `${(currentTime / Math.max(0.1, durationSec)) * 100}%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Live Critical Ops Detector Summary Strip */}
              <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-3 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => setRightTab('rules')}
                  className="rounded-md bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                >
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    Medal-Label OCR
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className={medalLabelConfig.enabled ? 'text-[#FF6B3D]' : 'text-zinc-500'}>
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
                    Kill-Feed OCR
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className={ocrConfig.enabled ? 'text-sky-400' : 'text-zinc-500'}>
                      {ocrConfig.enabled ? ocrConfig.playerName || 'Set IGN' : 'Off'}
                    </span>
                    <span className="text-zinc-500">±3.2s</span>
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

                    {localEngineHealth?.ok && (
                      <button
                        type="button"
                        disabled={isExporting}
                        onClick={() =>
                          handleNativeExport(
                            [selectedClip],
                            'clips',
                            selectedClip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Zap className="h-3.5 w-3.5" />
                        1080p60 Native Export
                      </button>
                    )}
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
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-between gap-4 py-4 text-center sm:flex-row sm:text-left">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">
                    {hasVideo ? 'Ready to scan your Critical Ops match' : 'No recording loaded'}
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    {hasVideo
                      ? 'Click Scan Video to detect local kills, headshots, wallbangs, round wins, and 1vX clutches.'
                      : 'Upload an .mp4, .webm, or .mov Critical Ops gameplay recording above to begin.'}
                  </p>
                </div>
                {hasVideo ? (
                  <button
                    type="button"
                    onClick={runFullScan}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-2 text-xs font-semibold text-white hover:bg-[#FF6B3D] whitespace-nowrap cursor-pointer"
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    Scan Video
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { void openRecordingPicker(); }}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-4 py-2 text-xs font-semibold text-white hover:bg-[#FF6B3D] whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Video
                  </button>
                )}

                {recentVods.length > 0 && (
                  <div className="mt-5 w-full max-w-md rounded-xl border border-white/[0.08] bg-[#111115]/90 p-3 text-left">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Recent Scans
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          clearAllVodMemory();
                          setRecentVods([]);
                        }}
                        className="text-[11px] text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      >
                        Clear History
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {recentVods.slice(0, 5).map((entry) => {
                        const topTags = Array.from(
                          new Set(entry.clips.flatMap((c) => c.tags || [])),
                        ).slice(0, 2);
                        return (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 hover:border-white/15"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (entry.sourceType === 'youtube') {
                                  setYoutubeUrl(entry.sourceRef);
                                } else {
                                  setStatusMessage(
                                    `Re-select "${entry.title}" to restore its ${entry.clips.length} saved clips.`,
                                  );
                                  void openRecordingPicker();
                                }
                              }}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="truncate text-xs font-medium text-zinc-200">
                                {entry.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                                <span className="rounded bg-white/10 px-1.5 py-0.5 text-zinc-200">
                                  {entry.clips.length} clips
                                </span>
                                {topTags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded bg-[#FF5420]/15 px-1.5 py-0.5 text-[#FF6B3D]"
                                  >
                                    {tag}
                                  </span>
                                ))}
                                <span>{formatRelativeTime(entry.updatedAt)}</span>
                              </div>
                            </button>
                            <button
                              type="button"
                              title="Forget"
                              onClick={() => {
                                deleteVodMemory(entry.id);
                                setRecentVods(listRecentVods());
                              }}
                              className="rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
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
                    <p className="text-sm font-medium text-zinc-200">
                      {clips.length === 0 ? 'No clips scanned yet' : 'No clips match this filter'}
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">
                      {clips.length === 0
                        ? 'Upload a Critical Ops recording and click Scan Video to extract highlights.'
                        : 'Switch back to All or adjust your Critical Ops detectors before re-scanning.'}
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
                hasVideo={hasVideo}
                showHudGuides={showOverlay}
                onToggleHudGuides={() => setShowOverlay((v) => !v)}
                onStartKillFeedCrop={handleStartKillFeedCrop}
                onStartMedalLabelCrop={handleStartMedalLabelCrop}
                onStartBannerCrop={handleStartBannerCrop}
                onExportCalibrationPack={handleExportCalibrationPack}
                onImportCalibrationPack={handleImportCalibrationPack}
                onResetPresetCalibration={handleResetPresetCalibration}
                isKillFeedCropActive={isKillFeedCrop}
                isMedalLabelCropActive={isMedalLabelCrop}
                isBannerCropActive={isBannerCrop}
                medalLabelConfig={medalLabelConfig}
                onChangeMedalLabelConfig={handleChangeMedalLabelConfig}
                onTestMedalLabelFrame={handleTestMedalLabelFrame}
                medalLabelTesting={medalLabelTesting}
                lastMedalLabelResult={lastMedalLabelResult}
                ocrConfig={ocrConfig}
                onChangeOcrConfig={handleChangeOcrConfig}
                onTestOcrFrame={handleTestOcrFrame}
                ocrTesting={ocrTesting}
                lastOcrResult={lastOcrResult}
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
                      exportSegmentsAsWebM(montageClips, 'flareclip-critical-ops-montage')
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
                      Click + Montage on any detected clip to stitch your best rounds into one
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
