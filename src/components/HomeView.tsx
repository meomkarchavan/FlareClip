import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Play, Upload, SlidersHorizontal, Layers, Scissors } from 'lucide-react';
import { DEMO_REELS, GAME_PRESETS } from '../cv/presets';
import { DemoReel } from '../cv/types';
import { renderDemoGameplayFrame } from '../cv/demoGameplay';
import { HeroCvPreview } from './HeroCvPreview';
import { UsageGuideSection } from './UsageGuideSection';

interface HomeViewProps {
  onOpenStudio: (options?: { reelId?: string; presetId?: string; triggerUpload?: boolean }) => void;
}

const ReelThumbnailCanvas: React.FC<{ reel: DemoReel }> = ({ reel }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const peakMoment = reel.moments[1] ?? reel.moments[0];
    renderDemoGameplayFrame(ctx, canvas.width, canvas.height, reel, peakMoment.timeSec + 0.25);
  }, [reel]);

  return (
    <canvas
      ref={ref}
      width={480}
      height={270}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
};

export const HomeView: React.FC<HomeViewProps> = ({ onOpenStudio }) => {
  const [selectedGameFilter, setSelectedGameFilter] = useState<string>('all');

  const filteredReels =
    selectedGameFilter === 'all'
      ? DEMO_REELS
      : DEMO_REELS.filter((r) => r.gameId === selectedGameFilter);

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA]">
      {/* 1. HERO SECTION — Asymmetric 2-column split (items-stretch) */}
      <section className="mx-auto max-w-[1380px] px-6 pt-12 pb-10 lg:pt-16 lg:pb-14">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
          {/* Left Narrative Column */}
          <div className="flex flex-col justify-between lg:col-span-6">
            <div>
              <p className="text-sm font-medium text-zinc-400">
                Browser computer vision · Zero cloud upload · Custom HUD icons
              </p>

              <h1
                className="mt-4 font-display font-bold tracking-tight text-white [text-wrap:balance]"
                style={{ fontSize: 'clamp(2.35rem, 4vw, 3.65rem)', lineHeight: 1.06 }}
              >
                Detect every kill, clutch, and death icon automatically
              </h1>

              <p className="mt-5 max-w-[54ch] text-base leading-relaxed text-zinc-400">
                Drop any local gameplay recording or test a live match reel. FlareClip inspects
                your game HUD using OpenCV-style ROI cropping, Normalized Cross-Correlation
                template matching, and HSV color masks—then exports clean 9:16 vertical clips
                and montages right in your browser.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onOpenStudio({ triggerUpload: true })}
                  className="inline-flex items-center gap-2.5 rounded-lg bg-[#FF5420] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#FF6B3D] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5420]"
                >
                  <Upload className="h-4 w-4" />
                  Upload Gameplay Video
                </button>

                <button
                  type="button"
                  onClick={() => onOpenStudio({ reelId: DEMO_REELS[0].id })}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] px-5 py-3 text-sm font-semibold text-zinc-200 transition-colors duration-150 hover:border-white/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="h-4 w-4" />
                  Try Live CV Studio
                </button>
              </div>
            </div>

            <div className="mt-10 border-t border-white/[0.08] pt-5 text-xs text-zinc-400">
              Pre-calibrated HUD templates for VALORANT · Counter-Strike 2 · Critical Ops · Apex Legends ·
              Warzone · Fortnite · Rocket League — plus custom PNG icon upload for any game.
            </div>
          </div>

          {/* Right Dominant Visual Anchor: Live CV Player */}
          <div className="lg:col-span-6">
            <HeroCvPreview onOpenInStudio={(reelId) => onOpenStudio({ reelId })} />
          </div>
        </div>

        {/* Full-Width 4-Column Metric Strip directly below Hero Split */}
        <div className="mt-12 grid grid-cols-2 gap-6 border-y border-white/[0.08] py-7 lg:grid-cols-4">
          <div>
            <div className="font-mono text-2xl font-semibold text-white tabular-nums">
              100% Local
            </div>
            <div className="mt-1 text-sm text-zinc-400">
              Runs in-browser on Canvas ImageData with zero API fees
            </div>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-white tabular-nums">
              &lt; 4 ms
            </div>
            <div className="mt-1 text-sm text-zinc-400">
              Average ZNCC + HSV evaluation per sampled video frame
            </div>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-white tabular-nums">
              6.5 sec
            </div>
            <div className="mt-1 text-sm text-zinc-400">
              Automatic multi-kill clustering window for Double to Ace clips
            </div>
          </div>
          <div>
            <div className="font-mono text-2xl font-semibold text-white tabular-nums">
              9:16 + 16:9
            </div>
            <div className="mt-1 text-sm text-zinc-400">
              Stacked facecam vertical framing and direct WebM clip export
            </div>
          </div>
        </div>
      </section>

      {/* 2. MECHANISM / CAPABILITIES — Asymmetric Bento Grid */}
      <section className="mx-auto max-w-[1380px] px-6 py-16">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-[#FF5420]">Deterministic vision pipeline</p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
            How image processing catches highlights faster than manual scrubbing
          </h2>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Card 01 — Wide Feature */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-7 lg:col-span-7">
            <div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>01. Template Matching (TM_CCOEFF_NORMED)</span>
                <SlidersHorizontal className="h-4 w-4 text-zinc-500" />
              </div>
              <h3 className="mt-4 font-display text-2xl font-semibold text-white">
                Match exact kill, headshot, and death icons inside HUD regions
              </h3>
              <p className="mt-3 max-w-[60ch] text-sm leading-relaxed text-zinc-400">
                Instead of guessing from generic motion or paying per-minute cloud LLM bills,
                FlareClip runs Zero-Mean Normalized Cross-Correlation inside your configured HUD
                bounding boxes. Upload any PNG screenshot of a game&apos;s kill or death icon—or
                capture an icon straight off a paused frame inside the studio.
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/[0.06] pt-4 font-mono text-xs text-zinc-400 tabular-nums">
              <span>24×24 zero-mean template</span>
              <span>Coarse-to-fine sliding window</span>
              <span>Threshold 0.50–0.95</span>
            </div>
          </div>

          {/* Card 02 — Compact Feature */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-7 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>02. HSV Color Masking</span>
                <Layers className="h-4 w-4 text-zinc-500" />
              </div>
              <h3 className="mt-4 font-display text-2xl font-semibold text-white">
                Verify kill flashes and red death vignettes with HSV filters
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400">
                Combine template correlation with hue-saturation-value pixel density masks to
                eliminate false positives when map lighting shifts. Inspect the live binary mask
                directly in the rule editor.
              </p>
            </div>
            <div className="mt-6 border-t border-white/[0.06] pt-4 font-mono text-xs text-zinc-400 tabular-nums">
              Wrap-around crimson H: 345°–22° · Live mask inspector
            </div>
          </div>

          {/* Card 03 — Compact Feature */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-7 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>03. Auto-Cluster Multi-Kills</span>
                <Scissors className="h-4 w-4 text-zinc-500" />
              </div>
              <h3 className="mt-4 font-display text-2xl font-semibold text-white">
                Pad pre-roll, post-roll, and merge streaks into one clip
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400">
                Every detected icon timestamp automatically pulls preceding setup footage and
                merges rapid kills into Double, Triple, 4K, or Ace clips—while tagging death
                icons separately so you can either exclude them or build a fail reel.
              </p>
            </div>
            <div className="mt-6 border-t border-white/[0.06] pt-4 font-mono text-xs text-zinc-400 tabular-nums">
              Configurable pre-roll (-4.5s) · Post-roll (+2.5s)
            </div>
          </div>

          {/* Card 04 — Wide Feature */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-7 lg:col-span-7">
            <div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>04. Vertical Split-Cam & Montage Builder</span>
                <ArrowRight className="h-4 w-4 text-zinc-500" />
              </div>
              <h3 className="mt-4 font-display text-2xl font-semibold text-white">
                Reframe for TikTok, Reels, and Shorts and export WebM directly
              </h3>
              <p className="mt-3 max-w-[60ch] text-sm leading-relaxed text-zinc-400">
                Switch any detected highlight between 16:9 widescreen, centered 9:16, or stacked
                9:16 split-facecam. Select your streamer webcam corner, burn in bold on-screen
                captions, queue clips into a montage, and render a real downloadable WebM file
                without leaving the tab.
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-white/[0.06] pt-4">
              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                WebM 30fps MediaRecorder · JSON EDL export
              </span>
              <button
                type="button"
                onClick={() => onOpenStudio({ reelId: DEMO_REELS[0].id })}
                className="text-sm font-semibold text-[#FF5420] hover:text-[#FF6B3D] whitespace-nowrap cursor-pointer"
              >
                Launch Editor
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3. EXPLORE COMMUNITY CLIPS — Interactive Filterable Showcase */}
      <section
        id="explore-clips"
        className="mx-auto max-w-[1380px] border-t border-white/[0.08] px-6 py-16"
      >
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <p className="text-sm font-medium text-[#FF5420]">Interactive match reels</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white">
              Click any highlight reel to run live CV detection
            </h2>
          </div>

          {/* Interactive segmented filter control */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#111115] p-1 border border-white/[0.08]">
            {[
              { id: 'all', label: 'All Games' },
              { id: 'valorant', label: 'VALORANT' },
              { id: 'critical-ops', label: 'Critical Ops' },
              { id: 'apex', label: 'Apex Legends' },
              { id: 'rocket-league', label: 'Rocket League' },
              { id: 'cs2', label: 'CS2' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedGameFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedGameFilter === tab.id
                    ? 'bg-[#FF5420] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {filteredReels.map((reel) => (
            <button
              key={reel.id}
              type="button"
              onClick={() => onOpenStudio({ reelId: reel.id })}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111115] text-left transition-colors duration-150 hover:border-white/20 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5420]"
            >
              <div className="relative aspect-video w-full overflow-hidden bg-[#09090B]">
                <ReelThumbnailCanvas reel={reel} />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs text-zinc-200">
                  <span className="font-mono tabular-nums">0:{String(reel.durationSec).padStart(2, '0')}</span>
                  <span className="font-medium text-white group-hover:text-[#FF5420] transition-colors">
                    Scan &amp; Edit
                  </span>
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <h3 className="font-display text-base font-semibold leading-snug text-white group-hover:text-[#FF5420] transition-colors">
                    {reel.title}
                  </h3>
                  <p className="mt-1.5 text-xs text-zinc-400">
                    {reel.gameName} · {reel.creator} · {reel.viewsLabel}
                  </p>
                </div>
                <div className="mt-4 border-t border-white/[0.06] pt-3 font-mono text-[11px] text-zinc-400 tabular-nums">
                  {reel.highlightSummary}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 4. SUPPORTED GAME PRESETS & CREATOR PROOF */}
      <section
        id="game-presets"
        className="mx-auto max-w-[1380px] border-t border-white/[0.08] px-6 py-16"
      >
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <p className="text-sm font-medium text-[#FF5420]">Pre-calibrated HUD profiles</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white">
              Ready-to-scan ROI presets or define your own icons
            </h2>
            <p className="mt-3 max-w-[58ch] text-sm leading-relaxed text-zinc-400">
              Every game below ships with tuned ROI boxes, template bitmaps, and HSV color
              windows. Playing a different title? Pick any preset, reposition the ROI sliders,
              and upload or capture your own kill or death icon right from a paused frame.
            </p>

            <div className="mt-8 divide-y divide-white/[0.08] border-y border-white/[0.08]">
              {GAME_PRESETS.map((preset) => (
                <div
                  key={preset.id}
                  className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-display text-base font-semibold text-white">
                        {preset.name}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {preset.genre} · {preset.rules.length} CV rules
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{preset.hudSummary}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenStudio({ presetId: preset.id })}
                    className="text-xs font-semibold text-zinc-200 hover:text-[#FF5420] transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    Load Preset →
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Creator Outcomes & Direct Conversion Block */}
          <div className="flex flex-col justify-between gap-8 lg:col-span-5">
            <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-7">
              <p className="text-sm font-medium text-zinc-400">Creator workflow outcomes</p>

              <div className="mt-6 space-y-6 divide-y divide-white/[0.08]">
                <div>
                  <p className="text-sm leading-relaxed text-zinc-200">
                    &ldquo;Before switching to HUD template detection, I spent 3 hours scrubbing
                    each 5-hour VALORANT VOD in Premiere. Capturing my kill-banner icon once now
                    pulls every 3K and clutch in under four minutes with zero cloud uploads.&rdquo;
                  </p>
                  <p className="mt-3 text-xs text-zinc-400">
                    Marcus Chen · Competitive Streamer, Radiant Desk · Saved 11 hrs/week
                  </p>
                </div>

                <div className="pt-6">
                  <p className="text-sm leading-relaxed text-zinc-200">
                    &ldquo;Because I can also flag the death icon, I keep separate timelines for
                    serious frag movies and funny fail Shorts—and the 9:16 split-cam exporter
                    formats both without touching an external editor.&rdquo;
                  </p>
                  <p className="mt-3 text-xs text-zinc-400">
                    Elena Rostova · Video Editor, Northstar Esports · 3.4× weekly Shorts output
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-7">
              <h3 className="font-display text-2xl font-bold text-white">
                Test it on your own gameplay footage
              </h3>
              <p className="mt-2 text-sm text-zinc-400">
                Your MP4 or WebM stays on your machine. Scan frames locally, capture your game&apos;s
                kill or death icon, and export vertical clips immediately.
              </p>
              <button
                type="button"
                onClick={() => onOpenStudio({ triggerUpload: true })}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#FF6B3D] whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Open CV Highlight Studio
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. HOW TO USE & RESOURCE GUIDE */}
      <section id="guide">
        <UsageGuideSection onLaunchStudio={() => onOpenStudio()} />
      </section>

      {/* 6. QUIET FOOTER */}
      <footer className="border-t border-white/[0.08]">
        <div className="mx-auto flex max-w-[1380px] flex-col items-start justify-between gap-4 px-6 py-8 sm:flex-row sm:items-center">
          <div className="font-display text-base font-bold text-white">FlareClip</div>
          <p className="text-xs text-zinc-500">
            Client-side computer vision highlight detector · ZNCC template matching &amp; HSV ROI pipeline
          </p>
          <button
            type="button"
            onClick={() => onOpenStudio()}
            className="text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
          >
            Launch Studio
          </button>
        </div>
      </footer>
    </div>
  );
};
