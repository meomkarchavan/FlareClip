import React from 'react';

interface UsageGuideSectionProps {
  compact?: boolean;
  onLaunchStudio?: () => void;
}

const GUIDE_STEPS = [
  {
    num: '01',
    title: 'Drop your Critical Ops recording into CV Studio',
    detail:
      'Load any local .mp4, .webm, or .mov Critical Ops match (480p–4K, including 3–4hr+ streams). Videos play directly from disk via browser object URLs with zero cloud uploads.',
  },
  {
    num: '02',
    title: 'Verify HUD alignment on a kill frame with 1-click Inspect',
    detail:
      'Pause on a kill or round-win frame and drag the colored HUD Guides (Medal Label, Kill-Feed, Round Banner, Alive HP Guard, and Alive Pips) if your screen is stretched or notched. Click Inspect Current Frame to verify all 5 layers instantly.',
  },
  {
    num: '03',
    title: 'Enter your In-Game Username for Kill-Feed fusion & Deaths',
    detail:
      'Pass 1 Medal-Label OCR already detects your local kills, headshots, wallbangs, and multi-kills automatically. Adding your Critical Ops IGN (or comma-separated aliases) enables Kill-Feed fusion (±2.5s) and optional Death clips.',
  },
  {
    num: '04',
    title: 'Scan the full match or a time range at 1.2s intervals',
    detail:
      'Click Scan Video. FlareClip skips spectator/menu frames via the 0.05ms Alive Guard, groups 3K+ rounds and 1vX Defuse clutches up to 32s, and enforces clean clip boundaries after every round win.',
  },
  {
    num: '05',
    title: 'Reframe to 9:16 Split Cam, build a montage, and export',
    detail:
      'Filter by Kills, Headshots, Deaths, or Victory, trim In/Out points, switch between 16:9 Landscape, 9:16 Center, or 9:16 Split Cam, and export playable .webm clips or CandidateMoment JSON manifests.',
  },
];

const RESOURCE_ROWS = [
  {
    stage: 'Idle / Live Preview + 0.05ms Alive Pips',
    cpu: '4–8% (1 core)',
    ram: '60–110 MB',
    gpu: '5–8% decode',
    network: '0 KB (local)',
  },
  {
    stage: 'Web Audio Waveform & Peak Boost (≤220 MB)',
    cpu: '15–25% (< 1s)',
    ram: '40–90 MB',
    gpu: 'None',
    network: '0 KB (local)',
  },
  {
    stage: '480p-Safe OCR Scan (Tesseract.js WASM)',
    cpu: '35–55% (1 core)',
    ram: '170–240 MB',
    gpu: '10–15% decode',
    network: '~15 MB 1× cache',
  },
  {
    stage: 'WebM Clip / Montage Export (30 fps)',
    cpu: '20–35% (VP9 encode)',
    ram: '+14 MB / 30s clip',
    gpu: '10–18% composite',
    network: '0 KB (local)',
  },
];

export const UsageGuideSection: React.FC<UsageGuideSectionProps> = ({
  compact = false,
  onLaunchStudio,
}) => {
  return (
    <div
      className={
        compact
          ? 'space-y-8'
          : 'mx-auto max-w-[1380px] border-t border-white/[0.08] px-6 py-16'
      }
    >
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-[#FF5420]">User guide &amp; system footprint</p>
          <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
            How Critical Ops detection works and what resources it uses
          </h2>
        </div>

        {onLaunchStudio && !compact && (
          <button
            type="button"
            onClick={onLaunchStudio}
            className="text-sm font-semibold text-[#FF5420] hover:text-[#FF6B3D] whitespace-nowrap shrink-0 cursor-pointer self-start md:self-auto"
          >
            Open CV Studio →
          </button>
        )}
      </div>

      {/* Step-by-Step Guide */}
      <div className={`mt-8 grid grid-cols-1 gap-8 ${compact ? '' : 'lg:grid-cols-12'}`}>
        <div className={compact ? '' : 'lg:col-span-6'}>
          <h3 className="text-sm font-semibold text-zinc-200">Step-by-step workflow</h3>
          <ol className="mt-4 divide-y divide-white/[0.08] border-y border-white/[0.08]">
            {GUIDE_STEPS.map((step) => (
              <li key={step.num} className="py-4">
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-xs font-semibold text-[#FF5420] tabular-nums shrink-0">
                    {step.num}.
                  </span>
                  <div>
                    <h4 className="font-display text-base font-semibold text-white">
                      {step.title}
                    </h4>
                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{step.detail}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        {/* Resource Footprint Breakdown */}
        <div className={`flex flex-col justify-between gap-6 ${compact ? '' : 'lg:col-span-6'}`}>
          <div>
            <h3 className="text-sm font-semibold text-zinc-200">
              Local resource usage (CPU, RAM, GPU, Network)
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              FlareClip runs lightweight change-gated pixel checks (&lt;0.1ms) before calling local
              Tesseract.js WASM OCR on cropped Critical Ops HUD strips—keeping scans fast on laptops
              and mobile browsers with zero cloud uploads.
            </p>

            <div className="mt-5 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111115]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] font-medium text-zinc-400">
                    <th className="py-3 px-4">Pipeline Stage</th>
                    <th className="py-3 px-3">CPU</th>
                    <th className="py-3 px-3">RAM</th>
                    <th className="py-3 px-3">GPU</th>
                    <th className="py-3 px-4 text-right">Network</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {RESOURCE_ROWS.map((row) => (
                    <tr key={row.stage} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-medium text-zinc-200">{row.stage}</td>
                      <td className="py-3 px-3 font-mono text-zinc-300 tabular-nums whitespace-nowrap">
                        {row.cpu}
                      </td>
                      <td className="py-3 px-3 font-mono text-zinc-300 tabular-nums whitespace-nowrap">
                        {row.ram}
                      </td>
                      <td className="py-3 px-3 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                        {row.gpu}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                        {row.network}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Practical performance tips */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-5">
            <h4 className="font-display text-sm font-semibold text-white">
              Tips for 480p VODs &amp; 3–4hr+ Ranked streams
            </h4>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-zinc-400">
              <li>
                <span className="font-semibold text-zinc-200">Large 1–4 GB streams:</span> Files
                over 220 MB automatically skip full-buffer audio decoding and stream straight from
                disk (~180 MB RAM) using the 0.05ms Alive Guard and pixel-change gates.
              </li>
              <li>
                <span className="font-semibold text-zinc-200">Stretched or notched screens:</span>{' '}
                Drag the colored HUD Guide boxes directly onto your Critical Ops HUD—coordinates
                auto-save to localStorage for every future recording.
              </li>
              <li>
                <span className="font-semibold text-zinc-200">Clean highlight feeds:</span> Audio
                peaks stay active for timeline waveforms and confidence boosts, while Audio-Only
                Clips stay off by default so gunfight noise never floods your clips list.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
