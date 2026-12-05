import React, { useRef, useState } from 'react';
import { ArrowRight, Crosshair, Layers, ShieldCheck, Trash2, Trophy, Upload, Users } from 'lucide-react';
import {
  clearAllVodMemory,
  deleteVodMemory,
  formatRelativeTime,
  listRecentVods,
  VodMemoryEntry,
} from '../cv/vodMemoryStore';
import { UsageGuideSection } from './UsageGuideSection';

interface HomeViewProps {
  onOpenStudio: (options?: { initialFile?: File; triggerUpload?: boolean }) => void;
}

const DETECTORS = [
  {
    icon: Crosshair,
    accent: 'text-[#FF5420]',
    title: 'Medal-Label OCR + Alive Guard',
    coords: 'ROI 43.0% × 27.5%',
    description:
      'Reads HEADSHOT, WALLBANG, NO SCOPE, KNIFE, DOUBLE/TRIPLE/QUADRUPLE KILL, and ACE directly in Pass 1—guarded by a 0.05ms top-right HP HUD check so teammate spectator kills never trigger false clips.',
  },
  {
    icon: ShieldCheck,
    accent: 'text-sky-400',
    title: 'Kill-Feed Username OCR',
    coords: 'ROI 68.0% × 22.0%',
    description:
      'Fuzzy-matches your in-game name or comma-separated aliases on the left (killer) or right (death) and fuses with Medal-Label hits within ±2.5s into one high-confidence event.',
  },
  {
    icon: Trophy,
    accent: 'text-amber-400',
    title: 'Round-End Banner OCR',
    coords: 'ROI 35.0% × 30.0%',
    description:
      'Captures COALITION WIN, THE BREACH WIN, and VICTORY banners while ignoring bomb-plant, team-flip, and timeout callouts—enforcing a hard clip boundary after every round.',
  },
  {
    icon: Users,
    accent: 'text-emerald-400',
    title: 'Defuse Alive-Pip Clutch Counter',
    coords: '10 Pips @ y = 5.6%',
    description:
      'Samples all 10 top-bar player pips in 0.05ms. When 1v2–1v5 Defuse clutch situations or 3K+ rounds occur, FlareClip expands the merge window up to 32s so full Aces stay in one clip.',
  },
  {
    icon: Layers,
    accent: 'text-zinc-200',
    title: '9:16 Split Cam & Local Export',
    coords: '16:9 / 9:16 WebM + JSON',
    description:
      'Reframe widescreen Critical Ops footage into 9:16 Center or 9:16 Split Cam with burn-in event tags, reorder favorites into a montage, and export .webm clips or CandidateMoment JSON locally.',
  },
];

export const HomeView: React.FC<HomeViewProps> = ({ onOpenStudio }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [recentVods, setRecentVods] = useState<VodMemoryEntry[]>(() =>
    listRecentVods(),
  );

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(file.name)) {
      onOpenStudio({ initialFile: file });
    }
  };

  return (
    <div className="bg-[#09090B] text-[#FAFAFA]">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,video/*"
        className="hidden"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Section 1: Critical Ops Hero + Direct Upload Dropzone */}
      <section className="mx-auto max-w-[1380px] px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
          {/* Left Column: Headline & Direct Actions */}
          <div className="flex flex-col justify-center lg:col-span-6">
            <p className="text-sm font-medium text-[#FF5420]">
              Critical Ops · Renewed HUD Auto-Clipper
            </p>
            <h1 className="mt-3 font-display text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-[54px] lg:leading-[1.06] [text-wrap:balance]">
              Turn full Critical Ops matches into ready-to-post highlights.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-zinc-400">
              FlareClip scans your local Critical Ops recordings directly in the browser—reading
              medal callouts, kill-feed aliases, round-win banners, and Defuse 1vX alive pips to
              cut headshots, multi-kills, Aces, and clutches automatically with zero cloud uploads.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#FF5420] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#FF6B3D] whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5420]"
              >
                <Upload className="h-4 w-4" />
                Upload Critical Ops Video
              </button>
              <button
                type="button"
                onClick={() => onOpenStudio()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.14] bg-white/[0.02] px-5 py-3 text-sm font-semibold text-zinc-200 transition-colors duration-150 hover:border-white/30 hover:text-white whitespace-nowrap cursor-pointer"
              >
                Open CV Studio
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-8 grid grid-cols-3 gap-6 border-t border-white/[0.08] pt-6">
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">0 KB</div>
                <div className="mt-0.5 text-xs text-zinc-400">Uploaded to cloud</div>
              </div>
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">1.2s</div>
                <div className="mt-0.5 text-xs text-zinc-400">Default VOD scan step</div>
              </div>
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">480p–4K</div>
                <div className="mt-0.5 text-xs text-zinc-400">Adaptive OCR scaling</div>
              </div>
            </div>

            {recentVods.length > 0 && (
              <div className="mt-6 rounded-xl border border-white/[0.08] bg-[#111115] p-3.5">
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
                          onClick={() =>
                            onOpenStudio({
                              triggerUpload: entry.sourceType === 'local',
                            })
                          }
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

          {/* Right Column: Interactive Dropzone + Critical Ops Renewed HUD Blueprint */}
          <div className="flex flex-col lg:col-span-6">
            <div className="flex flex-1 flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-6">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFileSelected(e.dataTransfer.files?.[0]);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`flex flex-1 flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-[#FF5420] bg-[#FF5420]/10'
                    : 'border-white/[0.14] bg-[#09090B] hover:border-white/30'
                }`}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.1] bg-[#111115] text-[#FF5420]">
                  <Upload className="h-5 w-5" />
                </div>
                <h2 className="mt-4 font-display text-lg font-semibold text-white">
                  Drop your Critical Ops recording (.mp4 / .webm / .mov)
                </h2>
                <p className="mt-2 max-w-sm text-xs leading-relaxed text-zinc-400">
                  Jumps straight into CV Studio with your video loaded. Large 3–4hr+ streams play
                  directly from disk at low memory.
                </p>
                <span className="mt-4 font-mono text-xs font-medium text-[#FF6B3D]">
                  Click to browse local files →
                </span>
              </div>

              {/* Critical Ops Renewed HUD Zone Schematic */}
              <div className="mt-5 border-t border-white/[0.08] pt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200">
                    Calibrated Critical Ops Renewed HUD Zones
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">
                    Draggable on Studio canvas
                  </span>
                </div>
                <div className="mt-3 relative aspect-[16/7] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#09090B]">
                  {/* Alive Pips Top Center */}
                  <div
                    className="absolute border border-dashed border-emerald-400/75 bg-emerald-400/10"
                    style={{ left: '35.5%', top: '7%', width: '29%', height: '14%' }}
                  >
                    <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 font-mono text-[9px] text-emerald-400 whitespace-nowrap">
                      ALIVE PIPS (1vX)
                    </span>
                  </div>

                  {/* Top-Right Alive HP Guard */}
                  <div
                    className="absolute border border-dashed border-violet-400/75 bg-violet-400/10"
                    style={{ left: '78%', top: '5%', width: '20%', height: '18%' }}
                  >
                    <span className="absolute bottom-0.5 left-1 font-mono text-[9px] text-violet-300 whitespace-nowrap">
                      ALIVE GUARD
                    </span>
                  </div>

                  {/* Medal-Label OCR Center */}
                  <div
                    className="absolute border border-dashed border-[#FF5420]/85 bg-[#FF5420]/12"
                    style={{ left: '42%', top: '40%', width: '16%', height: '15%' }}
                  >
                    <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 font-mono text-[9px] text-[#FF6B3D] whitespace-nowrap">
                      MEDAL OCR
                    </span>
                  </div>

                  {/* Round-End Banner Strip */}
                  <div
                    className="absolute border border-dashed border-amber-400/80 bg-amber-400/10"
                    style={{ left: '34%', top: '61%', width: '32%', height: '16%' }}
                  >
                    <span className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 font-mono text-[9px] text-amber-300 whitespace-nowrap">
                      ROUND BANNER OCR
                    </span>
                  </div>

                  {/* Kill-Feed Top Right */}
                  <div
                    className="absolute border border-dashed border-sky-400/80 bg-sky-400/10"
                    style={{ left: '68%', top: '34%', width: '30%', height: '34%' }}
                  >
                    <span className="absolute -bottom-3.5 left-1 font-mono text-[9px] text-sky-400 whitespace-nowrap">
                      KILL-FEED OCR
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Active Critical Ops Detection Pipeline */}
      <section className="border-t border-white/[0.08] py-16">
        <div className="mx-auto max-w-[1380px] px-6">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-[#FF5420]">Detection pipeline</p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
              Five focused detectors tuned for Critical Ops Ranked Defuse &amp; TDM
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
            {DETECTORS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111115] p-5"
                >
                  <div>
                    <Icon className={`h-4 w-4 ${item.accent}`} />
                    <h3 className="mt-3 font-display text-base font-semibold text-white">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                      {item.description}
                    </p>
                  </div>
                  <div className="mt-4 border-t border-white/[0.06] pt-3 font-mono text-[11px] text-zinc-500 tabular-nums">
                    {item.coords}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 3: Critical Ops Workflow & System Footprint Guide */}
      <section id="guide">
        <UsageGuideSection onLaunchStudio={() => onOpenStudio()} />
      </section>

      {/* Minimal Footer */}
      <footer className="border-t border-white/[0.08] py-8">
        <div className="mx-auto flex max-w-[1380px] flex-col items-center justify-between gap-4 px-6 text-xs text-zinc-500 sm:flex-row">
          <span className="font-display font-semibold text-zinc-300">FlareClip</span>
          <span>Local-first Critical Ops Renewed highlight extractor · 100% in-browser</span>
        </div>
      </footer>
    </div>
  );
};
