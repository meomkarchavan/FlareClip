import { DemoReel, FrameRuleEvaluation } from './types';
import { drawTemplateSymbol } from './templates';

/**
 * Renders a crisp, deterministic 16:9 gameplay frame for a DemoReel at time `t` seconds.
 * Crucially, it paints authentic HUD event emblems (kill skulls, headshot reticles,
 * death markers, victory crowns) into the exact normalized ROI regions so that
 * `evaluateFrameCV` runs genuine pixel-level ZNCC + HSV detection on the rendered frame.
 */
export function renderDemoGameplayFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  reel: DemoReel,
  t: number
) {
  ctx.save();

  // 1. Dynamic scene backdrop tailored to each game arena
  const swayX = Math.sin(t * 1.15) * width * 0.035;
  const swayY = Math.cos(t * 0.85) * height * 0.018;

  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  if (reel.sceneTheme === 'tactical-sandstone') {
    skyGrad.addColorStop(0, '#181E2A');
    skyGrad.addColorStop(0.46, '#2A2520');
    skyGrad.addColorStop(0.55, '#4A392A');
    skyGrad.addColorStop(1, '#1A1614');
  } else if (reel.sceneTheme === 'canyon-sunset') {
    skyGrad.addColorStop(0, '#1A1324');
    skyGrad.addColorStop(0.42, '#5C281B');
    skyGrad.addColorStop(0.56, '#9A4322');
    skyGrad.addColorStop(1, '#19110E');
  } else if (reel.sceneTheme === 'neon-stadium') {
    skyGrad.addColorStop(0, '#0B1324');
    skyGrad.addColorStop(0.48, '#13213D');
    skyGrad.addColorStop(0.56, '#14262E');
    skyGrad.addColorStop(1, '#090D16');
  } else {
    skyGrad.addColorStop(0, '#11161F');
    skyGrad.addColorStop(0.48, '#1E2530');
    skyGrad.addColorStop(0.56, '#262426');
    skyGrad.addColorStop(1, '#101014');
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // Perspective arena floor grid
  const horizonY = height * 0.52 + swayY;
  ctx.strokeStyle =
    reel.sceneTheme === 'neon-stadium'
      ? 'rgba(56, 189, 248, 0.22)'
      : 'rgba(255, 196, 148, 0.12)';
  ctx.lineWidth = 1;
  for (let i = -8; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(width * 0.5 + swayX + i * 28, horizonY);
    ctx.lineTo(width * 0.5 + swayX + i * 165, height);
    ctx.stroke();
  }
  for (let r = 1; r <= 6; r++) {
    const prog = (r + ((t * 1.4) % 1)) / 7;
    const y = horizonY + Math.pow(prog, 1.9) * (height - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Architectural / Arena silhouettes
  ctx.fillStyle = reel.sceneTheme === 'tactical-sandstone' ? '#2D251E' : '#181C24';
  // Left wall cover
  ctx.beginPath();
  ctx.moveTo(0, height * 0.18 + swayY);
  ctx.lineTo(width * 0.26 + swayX, height * 0.3 + swayY);
  ctx.lineTo(width * 0.26 + swayX, height * 0.72 + swayY);
  ctx.lineTo(0, height * 0.88 + swayY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  // Right cover box / pillar
  ctx.fillStyle = reel.sceneTheme === 'canyon-sunset' ? '#361D17' : '#20242E';
  ctx.beginPath();
  ctx.moveTo(width, height * 0.2 + swayY);
  ctx.lineTo(width * 0.72 + swayX, height * 0.32 + swayY);
  ctx.lineTo(width * 0.72 + swayX, height * 0.74 + swayY);
  ctx.lineTo(width, height * 0.86 + swayY);
  ctx.closePath();
  ctx.fill();

  // Active moment check
  const activeMoments = reel.moments.filter(
    (m) => t >= m.timeSec && t <= m.timeSec + m.durationSec
  );
  const activeKill = activeMoments.find((m) => m.category === 'kill');
  const activeHeadshot = activeMoments.find((m) => m.category === 'headshot');
  const activeDeath = activeMoments.find((m) => m.category === 'death');
  const activeVictory = activeMoments.find(
    (m) => m.category === 'victory' || m.category === 'round_win'
  );
  const isCriticalOps = reel.gameId === 'critical-ops';

  // Target silhouette / arena ball motion
  const targetX = width * 0.5 + Math.sin(t * 2.1) * width * 0.11 + swayX * 0.5;
  const targetY = height * 0.49 + Math.cos(t * 1.7) * height * 0.03 + swayY * 0.5;

  if (reel.sceneTheme === 'neon-stadium') {
    const ballR = height * 0.065;
    const glow = ctx.createRadialGradient(targetX, targetY, ballR * 0.2, targetX, targetY, ballR * 2.2);
    glow.addColorStop(0, 'rgba(255, 165, 50, 0.95)');
    glow.addColorStop(0.45, 'rgba(255, 84, 32, 0.42)');
    glow.addColorStop(1, 'rgba(255, 84, 32, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(targetX, targetY, ballR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.arc(targetX, targetY, ballR * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFF7ED';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    const bodyH = height * 0.14;
    const bodyW = bodyH * 0.36;
    ctx.fillStyle = activeKill || activeHeadshot ? '#FF6B3D' : '#CBD5E1';
    ctx.beginPath();
    ctx.arc(targetX, targetY - bodyH * 0.42, bodyW * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(targetX - bodyW * 0.45, targetY - bodyH * 0.25, bodyW * 0.9, bodyH * 0.65);

    if (activeKill || activeHeadshot) {
      const m = activeKill || activeHeadshot!;
      const elapsed = t - m.timeSec;
      if (elapsed < 0.35) {
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(width * 0.64, height * 0.82);
        ctx.lineTo(targetX, targetY - bodyH * 0.35);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255, 190, 80, 0.7)';
        ctx.beginPath();
        ctx.arc(targetX, targetY - bodyH * 0.35, 16 * (1 - elapsed / 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const recoil = activeKill || activeHeadshot ? 8 : 0;
    ctx.fillStyle = '#18181D';
    ctx.beginPath();
    ctx.moveTo(width * 0.62, height);
    ctx.lineTo(width * 0.68, height * 0.72 + recoil);
    ctx.lineTo(width * 0.86, height * 0.76 + recoil);
    ctx.lineTo(width * 0.96, height);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Center tactical crosshair
  const cx = width * 0.5;
  const cy = height * 0.5;
  ctx.strokeStyle = activeHeadshot ? '#F59E0B' : 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.6;
  const gap = activeKill || activeHeadshot ? 8 : 5;
  const arm = 7;
  ctx.beginPath();
  ctx.moveTo(cx - gap - arm, cy);
  ctx.lineTo(cx - gap, cy);
  ctx.moveTo(cx + gap, cy);
  ctx.lineTo(cx + gap + arm, cy);
  ctx.moveTo(cx, cy - gap - arm);
  ctx.lineTo(cx, cy - gap);
  ctx.moveTo(cx, cy + gap);
  ctx.lineTo(cx, cy + gap + arm);
  ctx.stroke();

  // Subtle match HUD bar (Critical Ops top-right HP/Armor/Ammo when alive; absent when dead/spectating)
  if (isCriticalOps) {
    if (!activeDeath) {
      ctx.fillStyle = 'rgba(9, 9, 14, 0.72)';
      ctx.fillRect(width * 0.785, height * 0.015, width * 0.2, height * 0.072);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(height * 0.04)}px "JetBrains Mono", monospace`;
      ctx.fillText('100  100  30/90', width * 0.796, height * 0.065);
    }
  } else {
    ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
    ctx.fillRect(width * 0.03, height * 0.87, width * 0.16, height * 0.08);
    ctx.fillStyle = activeDeath ? '#EF4444' : '#FAFAFA';
    ctx.font = `600 ${Math.round(height * 0.04)}px "JetBrains Mono", monospace`;
    ctx.fillText(activeDeath ? '0 HP' : '100 HP', width * 0.045, height * 0.925);
  }

  // --- REAL CRITICAL OPS / TACTICAL HUD TRIGGERS INSIDE EXACT NORMALIZED ROIs ---

  // 0. Critical Ops Top Defuse Alive Pips (y = 0.056)
  if (isCriticalOps) {
    const leftXs = [0.3726, 0.3822, 0.3918, 0.4017, 0.4114];
    const rightXs = [0.5886, 0.5983, 0.6082, 0.6178, 0.6274];
    const pipY = 0.056 * height;
    const pipW = Math.max(4, width * 0.0065);
    const pipH = Math.max(8, height * 0.022);

    // Determine live Defuse alive counts from latest moment up to `t`
    let leftAlive = 1;
    let rightAlive = 3;
    for (const m of reel.moments) {
      if (t >= m.timeSec) {
        if (m.leftAlive !== undefined) leftAlive = m.leftAlive;
        if (m.rightAlive !== undefined) rightAlive = m.rightAlive;
      }
    }

    // Scoreboard center backing strip
    ctx.fillStyle = 'rgba(9, 9, 14, 0.78)';
    ctx.fillRect(width * 0.36, height * 0.028, width * 0.28, height * 0.056);

    leftXs.forEach((nx, idx) => {
      const alive = idx < leftAlive;
      ctx.fillStyle = alive ? '#38BDF8' : '#3F3F46';
      ctx.fillRect(nx * width - pipW / 2, pipY - pipH / 2, pipW, pipH);
    });
    rightXs.forEach((nx, idx) => {
      const alive = idx < rightAlive;
      ctx.fillStyle = alive ? '#F97316' : '#3F3F46';
      ctx.fillRect(nx * width - pipW / 2, pipY - pipH / 2, pipW, pipH);
    });

    ctx.fillStyle = '#FAFAFA';
    ctx.font = `700 ${Math.round(height * 0.032)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('7  0:42  6', width * 0.5, pipY + pipH * 0.35);
    ctx.textAlign = 'start';
  }

  // A. Medal Icon + Crisp White Medal Label Text (medalLabelRoi: x 0.430, y 0.275, w 0.145, h 0.045)
  const medalMoment = activeHeadshot || activeKill;
  if (medalMoment) {
    if (isCriticalOps) {
      const iconX = width * 0.498;
      const iconY = height * 0.244;
      const iconSize = Math.round(height * 0.075);
      drawTemplateSymbol(
        ctx,
        medalMoment.category === 'headshot' ? 'headshot-crosshair' : 'kill-skull',
        iconX,
        iconY,
        iconSize
      );

      const labelText =
        medalMoment.medalLabelText ??
        (medalMoment.category === 'headshot' ? 'HEADSHOT' : 'KILL');
      const lx = width * 0.432;
      const ly = height * 0.276;
      const lw = width * 0.14;
      const lh = height * 0.042;
      ctx.fillStyle = 'rgba(8, 8, 12, 0.88)';
      ctx.fillRect(lx, ly, lw, lh);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(height * 0.026)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(labelText, lx + lw / 2, ly + lh * 0.72);
      ctx.textAlign = 'start';
    } else if (activeKill) {
      const iconSize = Math.round(width * 0.056);
      const kx = width * 0.5;
      const ky = height * 0.815;
      ctx.fillStyle = 'rgba(9, 9, 11, 0.82)';
      ctx.beginPath();
      ctx.arc(kx, ky, iconSize * 0.62, 0, Math.PI * 2);
      ctx.fill();
      drawTemplateSymbol(ctx, 'kill-skull', kx, ky, iconSize);
    }
  }

  // B. Kill Feed Row (Critical Ops: x 0.680, y 0.220, w 0.315, h 0.160)
  const feedMoment = activeHeadshot || activeKill || activeDeath;
  if (feedMoment) {
    const feedX = isCriticalOps ? width * 0.685 : width * 0.65;
    const feedY = isCriticalOps ? height * 0.232 : height * 0.055;
    const feedW = isCriticalOps ? width * 0.305 : width * 0.325;
    const feedH = height * 0.095;
    ctx.fillStyle = 'rgba(10, 10, 14, 0.92)';
    ctx.fillRect(feedX, feedY, feedW, feedH);
    ctx.strokeStyle =
      feedMoment.category === 'death'
        ? '#EF4444'
        : feedMoment.category === 'headshot'
        ? '#F59E0B'
        : '#38BDF8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(feedX, feedY, feedW, feedH);

    const isPlayerDeath = feedMoment.category === 'death';
    const killerName = isPlayerDeath ? 'EnemySniper' : reel.creator;
    const victimName = isPlayerDeath ? reel.creator : feedMoment.victim || 'Enemy';
    const weaponTag = feedMoment.weapon || 'RIFLE';

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(height * 0.032)}px "Plus Jakarta Sans", sans-serif`;
    const feedText = `${killerName}  ${weaponTag}  ${victimName}`;
    ctx.fillText(feedText, feedX + 8, feedY + feedH * 0.66);
  }

  // C. Center Death Screen & Death Icon
  if (activeDeath) {
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * 0.22,
      width * 0.5,
      height * 0.5,
      width * 0.62
    );
    vig.addColorStop(0, 'rgba(185, 28, 28, 0.08)');
    vig.addColorStop(1, 'rgba(185, 28, 28, 0.48)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    const iconSize = Math.round(width * 0.056);
    drawTemplateSymbol(ctx, 'death-skull', width * 0.5, height * 0.47, iconSize);
  }

  // D. Dark Translucent Horizontal Round-End Banner (roundBannerRoi: x 0.350, y 0.300, w 0.300, h 0.058)
  if (activeVictory) {
    const bx = isCriticalOps ? width * 0.35 : width * 0.28;
    const by = isCriticalOps ? height * 0.3 : height * 0.15;
    const bw = isCriticalOps ? width * 0.3 : width * 0.44;
    const bh = isCriticalOps ? height * 0.058 : height * 0.11;

    ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${Math.round(height * 0.034)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(activeVictory.label || 'COALITION WIN', bx + bw / 2, by + bh * 0.72);
    ctx.textAlign = 'start';
  }

  ctx.restore();
}

export interface HudGuideOverlayConfig {
  killFeedRoi?: { x: number; y: number; w: number; h: number };
  medalLabelRoi?: { x: number; y: number; w: number; h: number };
  roundBannerRoi?: { x: number; y: number; w: number; h: number };
  leftAlivePips?: { x: number; y: number }[];
  rightAlivePips?: { x: number; y: number }[];
  aliveReading?: {
    leftStates: boolean[];
    rightStates: boolean[];
    leftAlive: number;
    rightAlive: number;
    clutchContext?: string;
  } | null;
}

/**
 * Draws the 4 Critical Ops HUD Guide ROI boxes (Kill-Feed, Medal Label, Round Banner, Alive Pips)
 * plus any active CV rule boxes onto the preview canvas.
 */
export function drawCvOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  evaluations: FrameRuleEvaluation[],
  guides?: HudGuideOverlayConfig
) {
  ctx.save();

  const drawGuideBox = (
    roi: { x: number; y: number; w: number; h: number },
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

  if (guides?.killFeedRoi) {
    drawGuideBox(guides.killFeedRoi, '#38BDF8', 'KILL-FEED OCR', true);
  }
  if (guides?.medalLabelRoi) {
    drawGuideBox(guides.medalLabelRoi, '#FF5420', 'MEDAL LABEL OCR', false);
  }
  if (guides?.roundBannerRoi) {
    drawGuideBox(guides.roundBannerRoi, '#F59E0B', 'ROUND BANNER OCR', true);
  }

  if (guides?.leftAlivePips && guides?.rightAlivePips && guides.leftAlivePips.length > 0) {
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

  for (const ev of evaluations) {
    const rx = ev.roi.x * width;
    const ry = ev.roi.y * height;
    const rw = ev.roi.w * width;
    const rh = ev.roi.h * height;

    ctx.strokeStyle = ev.triggered ? ev.color : 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = ev.triggered ? 2.5 : 1.2;
    ctx.setLineDash(ev.triggered ? [] : [5, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    if (ev.triggered) {
      ctx.fillStyle = `${ev.color}22`;
      ctx.fillRect(rx, ry, rw, rh);
    }

    if (ev.bestMatchBox && ev.triggered) {
      const bx = ev.bestMatchBox.x * width;
      const by = ev.bestMatchBox.y * height;
      const bw = ev.bestMatchBox.w * width;
      const bh = ev.bestMatchBox.h * height;
      ctx.strokeStyle = '#FAFAFA';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
    }

    const scaleTag = ev.matchedScale ? `@${ev.matchedScale.toFixed(2).replace(/0$/, '')}x` : '';
    const labelText = `${ev.ruleName}  NCC ${ev.nccScore.toFixed(2)} ${scaleTag}  HSV ${(ev.hsvCoverage * 100).toFixed(0)}%`;
    ctx.font = `600 10px "JetBrains Mono", monospace`;
    const tw = ctx.measureText(labelText).width + 10;
    const lx = Math.min(rx, width - tw - 4);
    const ly = ry > 18 ? ry - 18 : ry + rh + 2;

    ctx.fillStyle = ev.triggered ? ev.color : 'rgba(9, 9, 11, 0.82)';
    ctx.fillRect(lx, ly, tw, 16);
    ctx.fillStyle = ev.triggered ? '#09090B' : '#D4D4D8';
    ctx.fillText(labelText, lx + 5, ly + 11.5);
  }
  ctx.restore();
}

/**
 * Draws a crisp, minimalist stylized streamer facecam frame for the top portion
 * of the 9:16 Split-Cam preview when using a built-in demo reel.
 */
export function drawStylizedFacecam(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  isHyped: boolean,
  creatorName: string
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Warm studio room backdrop
  const bg = ctx.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, '#14141A');
  bg.addColorStop(1, isHyped ? '#2C1810' : '#1B1A20');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Subtle amber studio key light halo
  const light = ctx.createRadialGradient(
    x + w * 0.78,
    y + h * 0.25,
    4,
    x + w * 0.78,
    y + h * 0.25,
    w * 0.55
  );
  light.addColorStop(0, isHyped ? 'rgba(255, 84, 32, 0.35)' : 'rgba(251, 146, 60, 0.18)');
  light.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = light;
  ctx.fillRect(x, y, w, h);

  // Minimalist creator silhouette with headset + subtle natural sway
  const bob = Math.sin(t * (isHyped ? 9 : 2.2)) * (isHyped ? 4 : 1.5);
  const cx = x + w * 0.5;
  const cy = y + h * 0.58 + bob;

  // Shoulders
  ctx.fillStyle = '#27272F';
  ctx.beginPath();
  ctx.ellipse(cx, cy + h * 0.42, w * 0.34, h * 0.34, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Head
  ctx.fillStyle = '#3F3F4A';
  ctx.beginPath();
  ctx.arc(cx, cy - h * 0.04, h * 0.23, 0, Math.PI * 2);
  ctx.fill();

  // Studio headphones arc & earcups
  ctx.strokeStyle = '#FAFAFA';
  ctx.lineWidth = Math.max(3, h * 0.045);
  ctx.beginPath();
  ctx.arc(cx, cy - h * 0.05, h * 0.26, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.fillStyle = '#18181D';
  ctx.fillRect(cx - h * 0.3, cy - h * 0.14, h * 0.09, h * 0.21);
  ctx.fillRect(cx + h * 0.21, cy - h * 0.14, h * 0.09, h * 0.21);
  ctx.strokeStyle = '#FF5420';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - h * 0.3, cy - h * 0.14, h * 0.09, h * 0.21);
  ctx.strokeRect(cx + h * 0.21, cy - h * 0.14, h * 0.09, h * 0.21);

  // Creator handle watermark bottom-left of facecam
  ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
  ctx.fillRect(x + 10, y + h - 26, Math.min(w - 20, 124), 18);
  ctx.fillStyle = '#E4E4E7';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText(`CAM · ${creatorName}`, x + 16, y + h - 13);

  ctx.restore();
}
