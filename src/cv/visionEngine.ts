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
 * Samples a 6x10px box around each of the 5 left and 5 right pip centers.
 * A pip counts as ALIVE if >= 35% of pixels in its 6x10px box have HSV saturation > 0.30 and value > 0.43.
 * If one team has 1 pip alive and the opposing team has >= 2 pips alive (and both teams have >= 1 lit pip,
 * confirming Defuse mode rather than TDM), tags clutchContext as "1vX" (1v2..1v5).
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
      if (s > 0.3 && v > 0.43) alivePixels++;
    }
    return alivePixels / pixelCount >= 0.35;
  };

  const leftStates = leftPips.map(checkPip);
  const rightStates = rightPips.map(checkPip);
  const leftAlive = leftStates.filter(Boolean).length;
  const rightAlive = rightStates.filter(Boolean).length;
  const isDefuseActive = leftAlive >= 1 && rightAlive >= 1;

  let clutchContext: string | undefined;
  if (isDefuseActive) {
    if (leftAlive === 1 && rightAlive >= 2) {
      clutchContext = `1v${rightAlive}`;
    } else if (rightAlive === 1 && leftAlive >= 2) {
      clutchContext = `1v${leftAlive}`;
    }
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

function countUniqueVisualKills(evList: DetectedEvent[]): {
  uniqueKills: number;
  effectiveKills: number;
} {
  const visual = evList.filter((e) => e.source !== 'audio');
  const killEvents = visual.filter((e) => KILL_CATEGORIES.has(e.category));
  let uniqueKills = 0;
  let lastKillT = -999;
  for (const ke of killEvents) {
    if (ke.timestampSec - lastKillT >= 1.4) {
      uniqueKills++;
      lastKillT = ke.timestampSec;
    }
  }
  const maxStreakFromLabel = Math.max(0, ...visual.map((e) => e.streakCount ?? 0));
  return {
    uniqueKills,
    effectiveKills: Math.max(uniqueKills, maxStreakFromLabel),
  };
}

/**
 * Round-scoped multi-kill & Ace clustering for Critical Ops Ranked Defuse & TDM:
 * - Tracks kills per round (resets whenever a "round_win" event occurs or gap > 45s between kills).
 * - Keeps standard mergeWindowSec (6.0s) for isolated 1K/2K kills.
 * - If a round accumulates >= 3 local-player kills OR has a 1vX clutch, expands merge window
 *   up to 32s within that round so a 25-second 5K Ace or slow 1v3 clutch merges into ONE continuous clip.
 * - Forces a hard clip boundary immediately after every "round_win" event so consecutive rounds never merge.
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
  const clusterInput = allowAudioOnly
    ? events
    : events.filter((e) => e.source !== 'audio');

  if (clusterInput.length === 0) return [];

  const sorted = [...clusterInput].sort((a, b) => a.timestampSec - b.timestampSec);

  // Step 1: Partition chronological events into rounds (reset on round_win or > 45s gap between kills)
  const rounds: DetectedEvent[][] = [];
  let roundBuf: DetectedEvent[] = [];
  let lastKillInRoundSec = -999;

  for (const ev of sorted) {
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
      rounds.push(roundBuf);
      roundBuf = [];
      lastKillInRoundSec = -999;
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

    for (let i = 0; i < list.length; i++) {
      const next = list[i];

      if (current.length === 0) {
        current = [next];
        if (next.category === 'round_win') {
          out.push({ events: current, isRoundScopedMerge: false });
          current = [];
        }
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
          const { effectiveKills: kCount } = countUniqueVisualKills(current);
          out.push({
            events: current,
            isRoundScopedMerge: markRoundScoped && kCount >= 3,
          });
          current = [];
        }
      } else {
        const { effectiveKills: kCount } = countUniqueVisualKills(current);
        out.push({
          events: current,
          isRoundScopedMerge: markRoundScoped && kCount >= 3,
        });
        if (next.category === 'round_win') {
          out.push({ events: [next], isRoundScopedMerge: false });
          current = [];
        } else {
          current = [next];
        }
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
  // but if a round accumulates >= 3 local kills OR has a 1vX clutch, expand merge window up to 32.0s.
  // Hard boundary after every round_win is guaranteed by Step 1 partitioning & clusterWithWindow.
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
