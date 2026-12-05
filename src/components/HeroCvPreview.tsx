import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Pause, Play, Smartphone, Monitor } from 'lucide-react';
import { DEMO_REELS, GAME_PRESETS } from '../cv/presets';
import {
  drawCvOverlay,
  drawStylizedFacecam,
  renderDemoGameplayFrame,
} from '../cv/demoGameplay';
import { evaluateFrameCV, formatTimecode } from '../cv/visionEngine';
import { FrameRuleEvaluation } from '../cv/types';

interface HeroCvPreviewProps {
  onOpenInStudio: (reelId: string) => void;
}

export const HeroCvPreview: React.FC<HeroCvPreviewProps> = ({ onOpenInStudio }) => {
  const reel = DEMO_REELS[0];
  const preset = GAME_PRESETS[0];

  const [isPlaying, setIsPlaying] = useState(true);
  const [showOverlay, setShowOverlay] = useState(true);
  const [format, setFormat] = useState<'16:9' | '9:16'>('16:9');
  const [currentTime, setCurrentTime] = useState(3.6);
  const [evaluations, setEvaluations] = useState<FrameRuleEvaluation[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(3.6);
  const lastTickRef = useRef<number | null>(null);

  useEffect(() => {
    if (!rawCanvasRef.current) {
      rawCanvasRef.current = document.createElement('canvas');
      rawCanvasRef.current.width = 640;
      rawCanvasRef.current.height = 360;
    }

    let rafId = 0;
    let frameCounter = 0;

    const tick = (now: number) => {
      if (lastTickRef.current === null) lastTickRef.current = now;
      const dt = Math.min(0.05, (now - lastTickRef.current) / 1000);
      lastTickRef.current = now;

      if (isPlaying) {
        timeRef.current = (timeRef.current + dt) % reel.durationSec;
      }

      const t = timeRef.current;
      const raw = rawCanvasRef.current!;
      const rawCtx = raw.getContext('2d', { willReadFrequently: true });
      const out = canvasRef.current;
      const outCtx = out?.getContext('2d');

      if (rawCtx && out && outCtx) {
        renderDemoGameplayFrame(rawCtx, raw.width, raw.height, reel, t);

        // Run real pixel-level ZNCC + HSV evaluation every 3 frames for smooth 60fps UI
        frameCounter++;
        let latestEvals = evaluations;
        if (frameCounter % 3 === 0 || !isPlaying) {
          latestEvals = evaluateFrameCV(raw, preset.rules, {});
          setEvaluations(latestEvals);
          setCurrentTime(t);
        }

        outCtx.fillStyle = '#09090B';
        outCtx.fillRect(0, 0, out.width, out.height);

        if (format === '16:9') {
          outCtx.drawImage(raw, 0, 0, out.width, out.height);
          if (showOverlay) {
            drawCvOverlay(outCtx, out.width, out.height, latestEvals);
          }
        } else {
          // 9:16 vertical split-cam composition centered inside viewport
          const vH = out.height;
          const vW = Math.round((vH * 9) / 16);
          const vx = Math.round((out.width - vW) / 2);

          // Dim blurred side context
          outCtx.save();
          outCtx.globalAlpha = 0.22;
          outCtx.drawImage(raw, 0, 0, out.width, out.height);
          outCtx.restore();

          // Top 36% facecam
          const camH = Math.round(vH * 0.36);
          const isHyped = latestEvals.some((e) => e.triggered);
          drawStylizedFacecam(outCtx, vx, 0, vW, camH, t, isHyped, reel.creator);

          // Bottom 64% center-cropped gameplay
          const gameH = vH - camH;
          const cropW = raw.height * (vW / gameH);
          const cropX = (raw.width - cropW) / 2;
          outCtx.drawImage(raw, cropX, 0, cropW, raw.height, vx, camH, vW, gameH);

          // Hairline vertical crop border
          outCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
          outCtx.lineWidth = 1.5;
          outCtx.strokeRect(vx, 0, vW, vH);

          // Active trigger caption inside vertical frame
          const hit = latestEvals.find((e) => e.triggered);
          if (hit) {
            outCtx.fillStyle = 'rgba(9, 9, 11, 0.85)';
            outCtx.fillRect(vx + 10, camH - 14, vW - 20, 26);
            outCtx.fillStyle = '#FAFAFA';
            outCtx.font = '700 11px "Bricolage Grotesque", sans-serif';
            outCtx.textAlign = 'center';
            outCtx.fillText(hit.ruleName.toUpperCase(), vx + vW / 2, camH + 3);
            outCtx.textAlign = 'start';
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      lastTickRef.current = null;
    };
  }, [isPlaying, showOverlay, format]);

  const jumpTo = (sec: number) => {
    timeRef.current = sec;
    setCurrentTime(sec);
  };

  const activeHit = evaluations.find((e) => e.triggered);

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-4">
      {/* Top toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="font-medium text-zinc-200">{reel.gameName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{formatTimecode(currentTime)}</span>
          <span aria-hidden="true">·</span>
          <span className={activeHit ? 'font-medium text-[#FF5420]' : 'text-zinc-400'}>
            {activeHit ? `Matched: ${activeHit.ruleName}` : 'Scanning HUD ROIs'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg bg-white/[0.05] p-0.5">
            <button
              type="button"
              onClick={() => setFormat('16:9')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                format === '16:9'
                  ? 'bg-[#FF5420] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              16:9
            </button>
            <button
              type="button"
              onClick={() => setFormat('9:16')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                format === '9:16'
                  ? 'bg-[#FF5420] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              9:16 Cam
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowOverlay((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showOverlay ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            ROIs
          </button>
        </div>
      </div>

      {/* Live Canvas Stage */}
      <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-white/[0.06] bg-[#09090B]">
        <canvas
          ref={canvasRef}
          width={640}
          height={360}
          className="h-full w-full object-cover"
        />
      </div>

      {/* Interactive Timeline with Event Markers */}
      <div className="mt-3 space-y-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] text-white transition-colors hover:bg-white/[0.1] shrink-0 cursor-pointer"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <div className="relative flex-1 py-2">
            <div className="relative h-2 w-full rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-[#FF5420]"
                style={{ width: `${(currentTime / reel.durationSec) * 100}%` }}
              />
              {reel.moments.map((m, idx) => (
                <button
                  key={`${m.timeSec}-${idx}`}
                  type="button"
                  onClick={() => jumpTo(m.timeSec + 0.25)}
                  title={`Jump to ${m.label} (${formatTimecode(m.timeSec)})`}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3.5 w-2 rounded-xs transition-transform hover:scale-125 cursor-pointer"
                  style={{
                    left: `${(m.timeSec / reel.durationSec) * 100}%`,
                    backgroundColor:
                      m.category === 'death'
                        ? '#EF4444'
                        : m.category === 'victory'
                        ? '#38BDF8'
                        : m.category === 'headshot'
                        ? '#F59E0B'
                        : '#22C55E',
                  }}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenInStudio(reel.id)}
            className="text-xs font-semibold text-[#FF5420] transition-colors hover:text-[#FF6B3D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect in Studio
          </button>
        </div>

        {/* Live ZNCC & HSV readout row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-white/[0.06] pt-2.5">
          {preset.rules.map((rule) => {
            const ev = evaluations.find((e) => e.ruleId === rule.id);
            const score = ev ? ev.nccScore : 0;
            const triggered = ev?.triggered ?? false;
            return (
              <div
                key={rule.id}
                className={`rounded-md px-2.5 py-1.5 transition-colors ${
                  triggered ? 'bg-white/[0.08]' : 'bg-white/[0.02]'
                }`}
              >
                <div className="truncate text-[11px] font-medium text-zinc-300">
                  {rule.name}
                </div>
                <div className="mt-0.5 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                  <span style={{ color: triggered ? rule.color : '#A1A1AA' }}>
                    NCC {score.toFixed(2)}
                  </span>
                  <span className="text-zinc-500">
                    {ev ? `${Math.round(ev.hsvCoverage * 100)}%` : '0%'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
