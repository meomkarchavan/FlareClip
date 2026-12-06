import {
  AlivePipsReading,
  CandidateMoment,
  ClipSource,
  DetectedEvent,
  DetectionSource,
  EventCategory,
  HighlightClip,
  NormalizedPoint,
  NormalizedRect,
} from './types';

export interface HudGuideOverlayConfig {
  killFeedRoi?: NormalizedRect;
  medalLabelRoi?: NormalizedRect;
  roundBannerRoi?: NormalizedRect;
  topRightHpRoi?: NormalizedRect;
  leftAlivePips?: NormalizedPoint[];
  rightAlivePips?: NormalizedPoint[];
  aliveReading?: AlivePipsReading | null;
}

/**
 * Draws the draggable Critical Ops HUD Guide ROI boxes
 * (Kill-Feed OCR, Medal Label OCR, Round Banner OCR, Alive HP Guard, and Defuse Alive Pips)
 * directly onto the preview canvas.
 */
export function drawHudGuideOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  guides?: HudGuideOverlayConfig
) {
  if (!guides) return;
  ctx.save();

  const drawGuideBox = (
    roi: NormalizedRect,
    stroke: string,
    label: string,
    labelBelow = true
  ) => {
    const x = roi.x * width;
    const y = roi.y * height;
    const w = roi.w * width;
    const h = roi.h * height;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);

    ctx.font = '600 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(label).width + 10;
    const lx = Math.max(2, Math.min(x, width - tw - 2));
    const ly = labelBelow && y + h + 18 < height ? y + h + 2 : Math.max(2, y - 18);
    ctx.fillStyle = 'rgba(9, 9, 11, 0.88)';
    ctx.fillRect(lx, ly, tw, 15);
    ctx.fillStyle = stroke;
    ctx.fillText(label, lx + 5, ly + 11);
  };

  if (guides.killFeedRoi) {
    drawGuideBox(guides.killFeedRoi, '#38BDF8', 'KILL-FEED OCR', true);
  }
  if (guides.medalLabelRoi) {
    drawGuideBox(guides.medalLabelRoi, '#FF5420', 'MEDAL LABEL OCR', false);
  }
  if (guides.roundBannerRoi) {
    drawGuideBox(guides.roundBannerRoi, '#F59E0B', 'ROUND BANNER OCR', true);
  }
  if (guides.topRightHpRoi) {
    drawGuideBox(guides.topRightHpRoi, '#A78BFA', 'ALIVE HP GUARD', true);
  }

  if (guides.leftAlivePips && guides.rightAlivePips && guides.leftAlivePips.length > 0) {
    const allPips = [...guides.leftAlivePips, ...guides.rightAlivePips];
    const minX = Math.min(...allPips.map((p) => p.x)) - 0.012;
    const maxX = Math.max(...allPips.map((p) => p.x)) + 0.012;
    const minY = Math.min(...allPips.map((p) => p.y)) - 0.018;
    const maxY = Math.max(...allPips.map((p) => p.y)) + 0.018;

    const bx = minX * width;
    const by = minY * height;
    const bw = (maxX - minX) * width;
    const bh = (maxY - minY) * height;
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);

    const pipW = Math.max(4, (6 / 1280) * width);
    const pipH = Math.max(7, (10 / 720) * height);

    guides.leftAlivePips.forEach((pt, idx) => {
      const lit = guides.aliveReading?.leftStates?.[idx];
      ctx.strokeStyle = lit ? '#22C55E' : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = lit ? 1.8 : 1;
      ctx.strokeRect(pt.x * width - pipW / 2, pt.y * height - pipH / 2, pipW, pipH);
    });
    guides.rightAlivePips.forEach((pt, idx) => {
      const lit = guides.aliveReading?.rightStates?.[idx];
      ctx.strokeStyle = lit ? '#F97316' : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = lit ? 1.8 : 1;
      ctx.strokeRect(pt.x * width - pipW / 2, pt.y * height - pipH / 2, pipW, pipH);
    });

    const readingText = guides.aliveReading
      ? `ALIVE PIPS ${guides.aliveReading.leftAlive}v${guides.aliveReading.rightAlive}${
          guides.aliveReading.clutchContext ? ` · CLUTCH ${guides.aliveReading.clutchContext}` : ''
        }`
      : 'ALIVE PIPS (DRAG)';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(readingText).width + 10;
    const lx = Math.max(2, bx + (bw - tw) / 2);
    const ly = by + bh + 2;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.88)';
    ctx.fillRect(lx, ly, tw, 15);
    ctx.fillStyle = guides.aliveReading?.clutchContext ? '#F59E0B' : '#22C55E';
    ctx.fillText(readingText, lx + 5, ly + 11);
  }

  ctx.restore();
}

/**
 * 0.05ms Defuse Alive-Pip Clutch Counter for Critical Ops Renewed.
 * Samples a 6x10px box around each of the 5 left (local team) and 5 right (enemy team) pip centers.
 * A pip counts as ALIVE if >= 35% of pixels in its 6x10px box have HSV saturation > 0.24 and value > 0.36.
 * In Critical Ops Defuse, the local player's team is ALWAYS leftAlivePips (even after halftime).
 * ONLY tags clutchContext = "1vX" when leftAlive === 1 AND rightAlive >= 2 (never when enemy is 1vX).
 */
let pipScratchCanvas: HTMLCanvasElement | null = null;
let pipScratchCtx: CanvasRenderingContext2D | null = null;

export function inspectDefuseAlivePips(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  leftPips: NormalizedPoint[],
  rightPips: NormalizedPoint[]
): AlivePipsReading {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight
      : source.height;

  const empty: AlivePipsReading = {
    leftAlive: 0,
    rightAlive: 0,
    leftStates: leftPips.map(() => false),
    rightStates: rightPips.map(() => false),
    isDefuseActive: false,
  };
  if (!srcW || !srcH) return empty;

  const pipW = 6;
  const pipH = 10;
  if (!pipScratchCanvas) {
    pipScratchCanvas = document.createElement('canvas');
    pipScratchCanvas.width = pipW;
    pipScratchCanvas.height = pipH;
    pipScratchCtx = pipScratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!pipScratchCtx) return empty;

  // Proportional 6x10px box relative to 1280x720 reference so 480p/720p/1080p/4K sample the exact pip bar
  const boxSrcW = Math.max(4, Math.round((pipW / 1280) * srcW));
  const boxSrcH = Math.max(6, Math.round((pipH / 720) * srcH));
  const halfW = boxSrcW / 2;
  const halfH = boxSrcH / 2;
  const pixelCount = pipW * pipH;

  const checkPip = (pt: NormalizedPoint): boolean => {
    const sx = Math.max(0, Math.min(srcW - boxSrcW, Math.round(pt.x * srcW - halfW)));
    const sy = Math.max(0, Math.min(srcH - boxSrcH, Math.round(pt.y * srcH - halfH)));
    pipScratchCtx!.drawImage(source, sx, sy, boxSrcW, boxSrcH, 0, 0, pipW, pipH);
    const { data } = pipScratchCtx!.getImageData(0, 0, pipW, pipH);

    let alivePixels = 0;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const rn = data[idx] / 255;
      const gn = data[idx + 1] / 255;
      const bn = data[idx + 2] / 255;
      const max = Math.max(rn, gn, bn);
      const min = Math.min(rn, gn, bn);
      const v = max;
      const s = max === 0 ? 0 : (max - min) / max;
      if (s > 0.24 && v > 0.36) alivePixels++;
    }
    return alivePixels / pixelCount >= 0.35;
  };

  const leftStates = leftPips.map(checkPip);
  const rightStates = rightPips.map(checkPip);
  const leftAlive = leftStates.filter(Boolean).length;
  const rightAlive = rightStates.filter(Boolean).length;
  const isDefuseActive = leftAlive >= 1 && rightAlive >= 1;

  // Local player's team is ALWAYS leftAlivePips; only a clutch when leftAlive === 1 && rightAlive >= 2
  let clutchContext: string | undefined;
  if (isDefuseActive && leftAlive === 1 && rightAlive >= 2) {
    clutchContext = `1v${rightAlive}`;
  }

  return {
    leftAlive,
    rightAlive,
    leftStates,
    rightStates,
    isDefuseActive,
    clutchContext,
  };
}

/**
 * Builds structured CandidateMoment records from raw local signals.
 */
export function buildCandidateMoments(events: DetectedEvent[]): CandidateMoment[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.timestampSec - b.timestampSec);
  const grouped: DetectedEvent[][] = [];
  let current: DetectedEvent[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].timestampSec - current[current.length - 1].timestampSec <= 2.2) {
      current.push(sorted[i]);
    } else {
      grouped.push(current);
      current = [sorted[i]];
    }
  }
  grouped.push(current);

  return grouped.map((bucket, idx) => {
    const signals = Array.from(new Set(bucket.map((e) => e.source)));
    const medalOcrEvent = bucket.find((e) => e.source === 'medal_ocr');
    const ocrEvent = bucket.find((e) => e.source === 'ocr');
    const bannerEvent = bucket.find((e) => e.source === 'banner');
    const audioEvent = bucket.find((e) => e.source === 'audio');
    const primary = bannerEvent ?? medalOcrEvent ?? ocrEvent ?? bucket[0];
    return {
      id: `cand-${idx + 1}-${Math.round(primary.timestampSec * 100)}`,
      timestampSec: primary.timestampSec,
      signals,
      primaryCategory: primary.category,
      confidence: Math.max(...bucket.map((e) => e.nccScore)),
      ocrText: bannerEvent?.detailText ?? ocrEvent?.detailText ?? medalOcrEvent?.detailText,
      medalBadge: bucket.find((e) => e.medalBadge)?.medalBadge ?? medalOcrEvent?.tag,
      clutchContext: bucket.find((e) => e.clutchContext)?.clutchContext,
      audioEnergy: audioEvent?.nccScore,
      verifiedBy: 'local',
    };
  });
}

const KILL_CATEGORIES: ReadonlySet<EventCategory> = new Set([
  'kill',
  'headshot',
  'multi_kill',
  'ace',
  'noscope',
  'knife',
  'wallbang',
]);

function normalizeRoundWinTag(ev: DetectedEvent): string {
  if (ev.tag && ev.tag.trim().length > 0) return ev.tag;
  const txt = (ev.detailText || '').toUpperCase();
  if (txt.includes('COALITION')) return 'Coalition Win';
  if (txt.includes('BREACH')) return 'Breach Win';
  if (txt.includes('VICTORY') || txt.includes('MATCH WON')) return 'Victory';
  return 'Round Win';
}

function collectClipSources(cluster: DetectedEvent[], hasClutchContext: boolean): ClipSource[] {
  const set = new Set<ClipSource>();
  for (const ev of cluster) {
    if (ev.fusedSources) {
      for (const s of ev.fusedSources) set.add(s);
    }
    if (ev.source === 'medal_ocr') set.add('medal_ocr');
    else if (ev.source === 'ocr') set.add('killfeed');
    else if (ev.source === 'banner') set.add('banner_ocr');
    else if (ev.source === 'audio') set.add('audio');
    if (ev.medalBadge || ev.medalTag) set.add('medal_ocr');
  }
  if (hasClutchContext) set.add('alive_pips');

  const order: ClipSource[] = ['medal_ocr', 'killfeed', 'banner_ocr', 'alive_pips', 'audio'];
  return order.filter((s) => set.has(s));
}

const KILL_CATEGORY_PRIORITY: Record<EventCategory, number> = {
  ace: 7,
  multi_kill: 6,
  wallbang: 5,
  noscope: 4,
  knife: 3,
  headshot: 2,
  kill: 1,
  clutch: 6,
  round_win: 0,
  victory: 0,
  death: 0,
  custom: 0,
};

const MEDAL_TAG_STREAK_FLOOR: Partial<Record<NonNullable<DetectedEvent['medalTag']>, number>> = {
  double: 2,
  triple: 3,
  quadruple: 4,
  ace: 5,
};

function getEventStreakFloor(ev: DetectedEvent): number {
  const fromCount = ev.streakCount ?? 0;
  const fromTag = ev.medalTag ? MEDAL_TAG_STREAK_FLOOR[ev.medalTag] ?? 0 : 0;
  const fromCategory = ev.category === 'ace' ? 5 : 0;
  return Math.max(fromCount, fromTag, fromCategory);
}

function hasKillfeedSource(ev: DetectedEvent): boolean {
  return ev.source === 'ocr' || Boolean(ev.fusedSources?.includes('killfeed'));
}

function hasMedalSource(ev: DetectedEvent): boolean {
  return (
    ev.source === 'medal_ocr' ||
    Boolean(ev.fusedSources?.includes('medal_ocr')) ||
    Boolean(ev.medalBadge || ev.medalTag)
  );
}

function pickHigherClutch(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  const na = Number(a.replace('1v', '')) || 0;
  const nb = Number(b.replace('1v', '')) || 0;
  return nb > na ? b : a;
}

function mergeTwoKillEvents(base: DetectedEvent, incoming: DetectedEvent): DetectedEvent {
  const basePrio = KILL_CATEGORY_PRIORITY[base.category] ?? 0;
  const incPrio = KILL_CATEGORY_PRIORITY[incoming.category] ?? 0;
  const richer = incPrio > basePrio ? incoming : base;

  const mergedClutch = pickHigherClutch(base.clutchContext, incoming.clutchContext);
  const mergedStreak = Math.max(getEventStreakFloor(base), getEventStreakFloor(incoming)) || undefined;

  const mergedSources = Array.from(
    new Set<ClipSource>([
      ...(base.fusedSources ?? []),
      ...(incoming.fusedSources ?? []),
      ...(hasMedalSource(base) || hasMedalSource(incoming) ? (['medal_ocr'] as ClipSource[]) : []),
      ...(hasKillfeedSource(base) || hasKillfeedSource(incoming)
        ? (['killfeed'] as ClipSource[])
        : []),
      ...(mergedClutch ? (['alive_pips'] as ClipSource[]) : []),
    ])
  );

  const pickSpecificTag = (a?: string, b?: string): string | undefined => {
    if (a && a !== 'Kill' && b && b !== 'Kill') {
      return incPrio > basePrio ? b : a;
    }
    if (b && b !== 'Kill') return b;
    if (a && a !== 'Kill') return a;
    return a ?? b;
  };

  const mergedTag = pickSpecificTag(base.tag, incoming.tag) ?? richer.tag ?? 'Kill';
  const mergedMedalBadge = pickSpecificTag(base.medalBadge, incoming.medalBadge);
  const mergedMedalTag =
    (incoming.medalTag && incoming.medalTag !== 'kill' ? incoming.medalTag : undefined) ??
    (base.medalTag && base.medalTag !== 'kill' ? base.medalTag : undefined) ??
    incoming.medalTag ??
    base.medalTag;

  const killfeedDetail =
    base.source === 'ocr'
      ? base.detailText
      : incoming.source === 'ocr'
      ? incoming.detailText
      : base.detailText ?? incoming.detailText;

  return {
    ...base,
    category: richer.category,
    fusedSources: mergedSources,
    tag: mergedTag,
    medalBadge: mergedMedalBadge,
    medalTag: mergedMedalTag,
    streakCount: mergedStreak,
    clutchContext: mergedClutch,
    nccScore: Math.max(base.nccScore, incoming.nccScore),
    detailText: killfeedDetail,
    ruleName:
      mergedSources.includes('medal_ocr') && mergedSources.includes('killfeed')
        ? `Kill-Feed + Medal (${mergedTag})`
        : richer.ruleName,
    color: mergedClutch
      ? '#FF5420'
      : richer.category === 'ace' || richer.category === 'multi_kill'
      ? '#FF5420'
      : richer.category === 'headshot'
      ? '#F59E0B'
      : richer.color,
  };
}

/**
 * Fuses and deduplicates visual kill events BEFORE kill counting and clustering:
 * - Any unpaired Kill-Feed kill and Medal-Label OCR kill/headshot/wallbang/noscope/knife/streak
 *   within 3.2s fuse into ONE logical kill (keeping richer medal tags AND both source badges,
 *   counting as 1 kill instead of 2).
 * - Any lingering Kill-Feed kill arriving within [t_win, t_win + 4.5s] after a round_win banner
 *   fuses into the preceding round-winning kill (within 5.5s) instead of inflating the kill count.
 * - Same-kill generic "Kill" + specific modifier medal ("Headshot"/"Wallbang"/etc.) within 1.5s
 *   also merge into 1 logical kill.
 */
function fuseAndDeduplicateEvents(events: DetectedEvent[]): DetectedEvent[] {
  const sorted = [...events].sort((a, b) => a.timestampSec - b.timestampSec);
  const roundWinTimes = sorted
    .filter((e) => e.category === 'round_win')
    .map((e) => e.timestampSec);

  const isInPostRoundWinWindow = (t: number): boolean =>
    roundWinTimes.some((tw) => t >= tw && t <= tw + 4.5);

  const nonKillEvents: DetectedEvent[] = [];
  const logicalKills: DetectedEvent[] = [];

  for (const ev of sorted) {
    if (ev.source === 'audio' || !KILL_CATEGORIES.has(ev.category)) {
      nonKillEvents.push(ev);
      continue;
    }

    const evHasMedal = hasMedalSource(ev);
    const evHasKf = hasKillfeedSource(ev);

    // 1. Cross-source fusion: unpaired Kill-Feed <-> unpaired Medal OCR within 3.2s
    let fusedIdx = -1;
    if (evHasMedal !== evHasKf) {
      for (let i = logicalKills.length - 1; i >= 0; i--) {
        const cand = logicalKills[i];
        if (ev.timestampSec - cand.timestampSec > 3.2) break;
        const candHasMedal = hasMedalSource(cand);
        const candHasKf = hasKillfeedSource(cand);
        if (
          (evHasMedal && !evHasKf && candHasKf && !candHasMedal) ||
          (evHasKf && !evHasMedal && candHasMedal && !candHasKf)
        ) {
          fusedIdx = i;
          break;
        }
      }
    }

    // 2. Lingering Kill-Feed row within [t_win, t_win + 4.5s] of a round_win banner:
    //    attach/merge into the round-winning kill if one happened within 5.5s prior
    if (fusedIdx < 0 && evHasKf && !evHasMedal && isInPostRoundWinWindow(ev.timestampSec)) {
      for (let i = logicalKills.length - 1; i >= 0; i--) {
        const cand = logicalKills[i];
        if (ev.timestampSec - cand.timestampSec <= 5.5) {
          fusedIdx = i;
          break;
        }
      }
    }

    // 3. Same-kill Medal OCR double-read (generic "Kill" + specific modifier within 1.5s,
    //    or identical medalTag within 2.2s)
    if (fusedIdx < 0 && evHasMedal && !evHasKf) {
      for (let i = logicalKills.length - 1; i >= 0; i--) {
        const cand = logicalKills[i];
        const dt = ev.timestampSec - cand.timestampSec;
        if (dt > 2.2) break;
        const sameTagRepeat =
          Boolean(ev.medalTag) && ev.medalTag === cand.medalTag && dt <= 2.2;
        const genericPlusSpecific =
          dt <= 1.5 &&
          getEventStreakFloor(ev) === 0 &&
          getEventStreakFloor(cand) === 0 &&
          (ev.category === 'kill' || cand.category === 'kill') &&
          hasMedalSource(cand);
        if (sameTagRepeat || genericPlusSpecific) {
          fusedIdx = i;
          break;
        }
      }
    }

    if (fusedIdx >= 0) {
      logicalKills[fusedIdx] = mergeTwoKillEvents(logicalKills[fusedIdx], ev);
    } else {
      logicalKills.push(ev);
    }
  }

  return [...nonKillEvents, ...logicalKills].sort((a, b) => a.timestampSec - b.timestampSec);
}

function sameKfVictim(a: DetectedEvent, b: DetectedEvent): boolean {
  const ta = (a.detailText ?? '').toLowerCase().trim();
  const tb = (b.detailText ?? '').toLowerCase().trim();
  if (!ta || !tb) return false;
  const va = ta.split(/\s+/).pop() ?? '';
  const vb = tb.split(/\s+/).pop() ?? '';
  if (va.length >= 3 && vb.length >= 3) {
    if (va.includes(vb) || vb.includes(va) || va.slice(0, 4) === vb.slice(0, 4)) {
      return true;
    }
    const setA = new Set(va);
    const setB = new Set(vb);
    let common = 0;
    for (const ch of setA) if (setB.has(ch)) common++;
    if (common / Math.max(setA.size, setB.size) >= 0.7) return true;
  }
  return false;
}

function countUniqueVisualKills(evList: DetectedEvent[]): {
  uniqueKills: number;
  effectiveKills: number;
} {
  const visual = evList.filter((e) => e.source !== 'audio');
  const killEvents = visual
    .filter((e) => KILL_CATEGORIES.has(e.category))
    .sort((a, b) => a.timestampSec - b.timestampSec);
  const allKfEvs = killEvents.filter((e) => e.source === 'ocr');
  const recentKfEvs: DetectedEvent[] = [];
  let uniqueKills = 0;
  let lastKillT = -999;

  for (const ke of killEvents) {
    const dt = ke.timestampSec - lastKillT;
    if (ke.source === 'ocr') {
      const isLingering = recentKfEvs.some(
        (prev) => ke.timestampSec - prev.timestampSec < 6.5 && sameKfVictim(prev, ke)
      );
      recentKfEvs.push(ke);
      if (isLingering) continue;
      uniqueKills += 1;
      lastKillT = ke.timestampSec;
    } else {
      const nearKf = allKfEvs.some((k) => Math.abs(ke.timestampSec - k.timestampSec) <= 4.5);
      if (dt >= 1.4 && !nearKf) {
        uniqueKills += 1;
        lastKillT = ke.timestampSec;
      }
    }
  }
  // Trust explicit game-streak medal labels as a minimum floor (DOUBLE=2, TRIPLE=3, QUAD=4, ACE=5)
  const maxStreakFromLabel = Math.max(0, ...visual.map((e) => getEventStreakFloor(e)));
  return {
    uniqueKills,
    effectiveKills: Math.max(uniqueKills, maxStreakFromLabel),
  };
}

/**
 * Round-scoped multi-kill & Ace clustering for Critical Ops Ranked Defuse & TDM:
 * - First fuses/deduplicates Medal OCR + Kill-Feed OCR hits within 3.2s into 1 logical kill.
 * - Tracks kills per round (resets after round_win + 4.5s grace window, or gap > 45s between kills).
 * - Trailing kill/medal events within [t_win, t_win + 4.5s] attach to the ending round's clip
 *   instead of starting a duplicate post-round clip.
 * - Keeps standard mergeWindowSec (6.0s) for isolated 1K/2K kills.
 * - If a round accumulates >= 3 logical kills OR has a 1vX clutch, expands merge window
 *   up to 32s within that round so a 25-second 5K Ace or slow 1v3 clutch merges into ONE clip.
 * - When `createAudioOnlyClips` is false (default), audio peaks NEVER create standalone clips;
 *   they only attach to and boost confidence of overlapping visual clips (±3.0s).
 */
export function clusterEventsIntoClips(
  events: DetectedEvent[],
  options: {
    gameId: string;
    gameName: string;
    durationSec: number;
    preRollSec: number;
    postRollSec: number;
    mergeWindowSec: number;
    createAudioOnlyClips?: boolean;
  }
): HighlightClip[] {
  if (events.length === 0) return [];
  const allowAudioOnly = Boolean(options.createAudioOnlyClips);

  const audioEvents = events.filter((e) => e.source === 'audio');
  const rawVisualInput = allowAudioOnly
    ? events
    : events.filter((e) => e.source !== 'audio');

  if (rawVisualInput.length === 0) return [];

  // Step 0: Fuse & deduplicate Medal OCR + Kill-Feed OCR kills within 3.2s before counting/clustering
  const sorted = fuseAndDeduplicateEvents(rawVisualInput);

  // Step 1: Partition chronological events into rounds.
  // When round_win fires at t_win, keep accepting trailing events in [t_win, t_win + 4.5s]
  // into the ending round; only start a new round strictly after t_win + 4.5s.
  const POST_ROUND_WIN_GRACE_SEC = 4.5;
  const rounds: DetectedEvent[][] = [];
  let roundBuf: DetectedEvent[] = [];
  let lastKillInRoundSec = -999;
  let activeRoundWinSec: number | null = null;

  for (const ev of sorted) {
    if (activeRoundWinSec !== null) {
      if (
        ev.category !== 'round_win' &&
        ev.timestampSec <= activeRoundWinSec + POST_ROUND_WIN_GRACE_SEC
      ) {
        // Attach lingering post-round-win kill/medal events to the ending round
        roundBuf.push(ev);
        continue;
      }
      // Strictly past t_win + 4.5s (or a new round_win): close the ending round
      if (roundBuf.length > 0) {
        rounds.push(roundBuf);
      }
      roundBuf = [];
      lastKillInRoundSec = -999;
      activeRoundWinSec = null;
    }

    const isVisualKill = ev.source !== 'audio' && KILL_CATEGORIES.has(ev.category);
    if (isVisualKill) {
      if (
        roundBuf.length > 0 &&
        lastKillInRoundSec > -900 &&
        ev.timestampSec - lastKillInRoundSec > 45.0
      ) {
        rounds.push(roundBuf);
        roundBuf = [];
        lastKillInRoundSec = -999;
      }
      lastKillInRoundSec = ev.timestampSec;
    }

    roundBuf.push(ev);

    if (ev.category === 'round_win') {
      activeRoundWinSec = ev.timestampSec;
    }
  }
  if (roundBuf.length > 0) rounds.push(roundBuf);

  interface BuiltCluster {
    events: DetectedEvent[];
    isRoundScopedMerge: boolean;
  }

  const clusterWithWindow = (
    list: DetectedEvent[],
    windowSec: number,
    markRoundScoped: boolean
  ): BuiltCluster[] => {
    const out: BuiltCluster[] = [];
    let current: DetectedEvent[] = [];
    let currentRoundWinSec: number | null = null;

    for (let i = 0; i < list.length; i++) {
      const next = list[i];

      if (current.length === 0) {
        current = [next];
        currentRoundWinSec = next.category === 'round_win' ? next.timestampSec : null;
        continue;
      }

      // If this cluster already captured round_win at t_win, attach any trailing events
      // within [t_win, t_win + 4.5s] so they never spawn a duplicate clip after the round ends.
      if (currentRoundWinSec !== null) {
        if (
          next.category !== 'round_win' &&
          next.timestampSec <= currentRoundWinSec + POST_ROUND_WIN_GRACE_SEC
        ) {
          current.push(next);
          continue;
        }
        const { effectiveKills: kCount } = countUniqueVisualKills(current);
        out.push({
          events: current,
          isRoundScopedMerge: markRoundScoped && kCount >= 3,
        });
        current = [next];
        currentRoundWinSec = next.category === 'round_win' ? next.timestampSec : null;
        continue;
      }

      const prev = current[current.length - 1];
      const hasClutchContext =
        current.some((e) => Boolean(e.clutchContext)) || Boolean(next.clutchContext);

      const isBannerAfterKills =
        next.category === 'round_win' &&
        current.some((e) => KILL_CATEGORIES.has(e.category) && e.source !== 'audio');

      const effectiveWindow = hasClutchContext
        ? Math.max(windowSec, 32.0)
        : isBannerAfterKills
        ? Math.max(windowSec, 9.0)
        : windowSec;

      if (next.timestampSec - prev.timestampSec <= effectiveWindow) {
        current.push(next);
        if (next.category === 'round_win') {
          currentRoundWinSec = next.timestampSec;
        }
      } else {
        const { effectiveKills: kCount } = countUniqueVisualKills(current);
        out.push({
          events: current,
          isRoundScopedMerge: markRoundScoped && kCount >= 3,
        });
        current = [next];
        currentRoundWinSec = next.category === 'round_win' ? next.timestampSec : null;
      }
    }
    if (current.length > 0) {
      const { effectiveKills: kCount } = countUniqueVisualKills(current);
      out.push({
        events: current,
        isRoundScopedMerge: markRoundScoped && kCount >= 3,
      });
    }
    return out;
  };

  // Step 2: Within each round, keep standard mergeWindowSec (6.0s) for isolated 1K/2K kills,
  // but if a round accumulates >= 3 logical kills OR has a 1vX clutch, expand merge window up to 32.0s.
  // Round boundaries are enforced strictly after t_win + 4.5s by Step 1 partitioning & clusterWithWindow.
  const clusters: BuiltCluster[] = [];

  for (const roundEvents of rounds) {
    const { effectiveKills: roundKills } = countUniqueVisualKills(roundEvents);
    const hasClutchInRound = roundEvents.some((e) => Boolean(e.clutchContext));

    if (roundKills >= 3 || hasClutchInRound) {
      clusters.push(
        ...clusterWithWindow(
          roundEvents,
          Math.max(options.mergeWindowSec, 32.0),
          roundKills >= 3
        )
      );
    } else {
      clusters.push(...clusterWithWindow(roundEvents, options.mergeWindowSec, false));
    }
  }

  return clusters.map(({ events: rawCluster, isRoundScopedMerge }, idx) => {
    const firstVisualTime = rawCluster[0].timestampSec;
    const lastVisualTime = rawCluster[rawCluster.length - 1].timestampSec;

    // If audio-only clips are OFF, still attach overlapping audio peaks (±3.0s) to boost confidence
    const cluster = [...rawCluster];
    if (!allowAudioOnly && audioEvents.length > 0) {
      for (const ae of audioEvents) {
        if (ae.timestampSec >= firstVisualTime - 3.0 && ae.timestampSec <= lastVisualTime + 3.0) {
          cluster.push(ae);
        }
      }
    }

    const startSec = Math.max(0, Number((firstVisualTime - options.preRollSec).toFixed(2)));
    const endSec = Math.min(
      options.durationSec,
      Number((lastVisualTime + options.postRollSec).toFixed(2))
    );

    const visualEvents = cluster.filter((e) => e.source !== 'audio');
    const audioOnly = visualEvents.length === 0;

    const { effectiveKills } = countUniqueVisualKills(visualEvents);

    const clutchContexts = visualEvents
      .map((e) => e.clutchContext)
      .filter((c): c is string => Boolean(c));
    const bestClutchContext =
      clutchContexts.sort((a, b) => {
        const na = Number(a.replace('1v', '')) || 0;
        const nb = Number(b.replace('1v', '')) || 0;
        return nb - na;
      })[0] ?? undefined;

    const hasHeadshot = visualEvents.some(
      (e) => e.category === 'headshot' || e.medalTag === 'headshot' || e.tag === 'Headshot'
    );
    const hasWallbang = visualEvents.some(
      (e) => e.category === 'wallbang' || e.medalTag === 'wallbang' || e.tag === 'Wallbang'
    );
    const hasNoScope = visualEvents.some(
      (e) => e.category === 'noscope' || e.medalTag === 'noscope' || e.tag === 'No-Scope'
    );
    const hasKnife = visualEvents.some(
      (e) => e.category === 'knife' || e.medalTag === 'knife' || e.tag === 'Knife'
    );
    const hasAce =
      visualEvents.some((e) => e.category === 'ace' || e.medalTag === 'ace') ||
      effectiveKills >= 5;
    const roundWinEvent = visualEvents.find((e) => e.category === 'round_win');
    const hasRoundWin = Boolean(roundWinEvent);
    const hasVictory = visualEvents.some((e) => e.category === 'victory');
    const hasDeath = visualEvents.some((e) => e.category === 'death');

    // Build structured tags[] array for pill badges, titles, captions & strict tab filters
    const tags: string[] = [];
    const addTag = (t: string) => {
      if (t && !tags.includes(t)) tags.push(t);
    };

    if (audioOnly) {
      addTag('Audio Peak');
    } else {
      if (bestClutchContext) addTag(`${bestClutchContext} Clutch`);
      if (hasAce) addTag('5K Ace');
      else if (effectiveKills >= 4) addTag(isRoundScopedMerge || hasRoundWin ? '4K Round' : '4K Quad');
      else if (effectiveKills === 3) addTag(isRoundScopedMerge || hasRoundWin ? '3K Round' : '3K Triple');
      else if (effectiveKills === 2) addTag('2K Double');

      if (hasHeadshot) addTag('Headshot');
      if (hasWallbang) addTag('Wallbang');
      if (hasNoScope) addTag('No-Scope');
      if (hasKnife) addTag('Knife');

      if (
        effectiveKills >= 1 &&
        !hasAce &&
        effectiveKills < 2 &&
        !hasHeadshot &&
        !hasWallbang &&
        !hasNoScope &&
        !hasKnife
      ) {
        addTag('Kill');
      }

      if (roundWinEvent) addTag(normalizeRoundWinTag(roundWinEvent));
      else if (hasVictory) addTag('Victory');

      if (hasDeath) addTag('Death');

      if (tags.length === 0) {
        addTag(visualEvents[0]?.tag ?? visualEvents[0]?.ruleName ?? 'Highlight');
      }
    }

    const sources = collectClipSources(cluster, Boolean(bestClutchContext));
    const signals: DetectionSource[] = Array.from(new Set(cluster.map((e) => e.source)));

    let primaryCategory: EventCategory = visualEvents[0]?.category ?? 'kill';
    if (audioOnly) {
      primaryCategory = 'custom';
    } else if (bestClutchContext) {
      primaryCategory = 'clutch';
    } else if (hasAce) {
      primaryCategory = 'ace';
    } else if (effectiveKills >= 2) {
      primaryCategory = 'multi_kill';
    } else if (hasWallbang) {
      primaryCategory = 'wallbang';
    } else if (hasNoScope) {
      primaryCategory = 'noscope';
    } else if (hasKnife) {
      primaryCategory = 'knife';
    } else if (hasHeadshot) {
      primaryCategory = 'headshot';
    } else if (hasRoundWin) {
      primaryCategory = 'round_win';
    } else if (hasVictory) {
      primaryCategory = 'victory';
    } else if (hasDeath && effectiveKills === 0) {
      primaryCategory = 'death';
    } else if (effectiveKills >= 1) {
      primaryCategory = 'kill';
    }

    const title = audioOnly
      ? 'High-Energy Gunfight Spike'
      : tags.slice(0, 3).join(' · ') || `Highlight #${idx + 1}`;

    const caption = audioOnly
      ? 'HIGH-ENERGY GUNFIGHT'
      : tags
          .slice(0, 3)
          .map((t) => t.toUpperCase())
          .join(' · ');

    const peakNcc = Math.max(...cluster.map((e) => e.nccScore));
    const peakHsv = Math.max(...cluster.map((e) => e.hsvCoverage));

    return {
      id: `clip-${idx + 1}-${Math.round(firstVisualTime * 100)}`,
      title,
      gameId: options.gameId,
      gameName: options.gameName,
      startSec,
      endSec: Math.max(startSec + 2, endSec),
      events: cluster,
      primaryCategory,
      caption,
      inMontage: idx < 3 && primaryCategory !== 'death' && !audioOnly,
      aspectPreset: '9:16-split',
      peakNcc,
      peakHsv,
      signals,
      sources,
      tags,
      clutchContext: bestClutchContext,
    };
  });
}

export function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  const whole = Math.floor(rem);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}`;
  }
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}
