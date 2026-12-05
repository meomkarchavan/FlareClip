import React from 'react';

interface UsageGuideSectionProps {
  compact?: boolean;
  onLaunchStudio?: () => void;
}

const GUIDE_STEPS = [
  {
    num: '01',
    title: 'Pick your game preset and load a local recording',
    detail:
      'Open Studio, choose a built-in preset (Critical Ops, VALORANT, CS2, Apex Legends, Warzone, Fortnite, or Rocket League), and click Upload MP4/WebM. FlareClip decodes your audio track immediately inside the browser — nothing is uploaded.',
  },
  {
    num: '02',
    title: 'Enter your In-Game Username & draw the Kill-Feed box (Primary)',
    detail:
      'In the Detector tab, type your in-game name (or comma-separated aliases), click Draw Kill-Feed Box around the kill feed, and click Test OCR Frame. Local Tesseract.js isolates bright HUD text so kills (name on left) and deaths (name on right) work at any resolution.',
  },
  {
    num: '03',
    title: 'Tune Web Audio Action Peaks & Masked Edge Medals',
    detail:
      'Audio Action Peaks automatically spotlight gunfights and kill chimes on your timeline waveform. For Critical Ops, pick any of the 8 bundled Renewed Medals (or crop a medal from your video) using Pentagon-Masked Sobel Edge matching that ignores moving 3D map backgrounds.',
  },
  {
    num: '04',
    title: 'Scan the full video to fuse signals and cluster multi-kills',
    detail:
      'Click Scan Video. FlareClip combines Kill-Feed OCR, Web Audio spikes, and Masked Edge medals into structured candidate moments, pads pre-roll/post-roll footage, and merges rapid kills into Double, Triple, 4K, or Ace clips.',
  },
  {
    num: '05',
    title: 'Reframe for 9:16 vertical, build a montage, and export',
    detail:
      'Select any detected clip to adjust Trim Start/End and captions, switch between 16:9 Landscape, 9:16 Center, or 9:16 Split Cam, queue favorites in Montage, and download a playable .webm video or .json manifest.',
  },
];

const RESOURCE_ROWS = [
  {
    stage: 'Idle / Live Preview (Masked Edge CV)',
    cpu: '5–10% (1 core)',
    ram: '65–115 MB',
    gpu: '5–8% decode',
    network: '0 KB (local)',
  },
  {
    stage: 'Web Audio Waveform & Peak Pass',
    cpu: '15–25% (< 1s)',
    ram: '40–90 MB',
    gpu: 'None',
    network: '0 KB (local)',
  },
  {
    stage: 'Kill-Feed OCR Scan (Tesseract.js WASM)',
    cpu: '35–55% (1 core)',
    ram: '180–260 MB',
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
    <div className={compact ? 'space-y-8' : 'mx-auto max-w-[1380px] border-t border-white/[0.08] px-6 py-16'}>
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-[#FF5420]">User guide &amp; system footprint</p>
          <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
            How to calibrate icon detection and what resources it uses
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
          <h3 className="text-sm font-semibold text-zinc-200">
            Step-by-step workflow
          </h3>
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
                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                      {step.detail}
                    </p>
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
              Because FlareClip downsamples HUD regions to a 480p working buffer and runs
              coarse-to-fine ZNCC template matching instead of loading gigabyte AI weights,
              it runs smoothly on laptops and mid-range phones with zero cloud uploads.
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
              Practical tips for fastest scanning &amp; highest accuracy
            </h4>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-zinc-400">
              <li>
                <span className="font-semibold text-zinc-200">Large 1–4 GB VODs:</span>{' '}
                Your browser streams local files directly from disk via object URLs, so even a
                1-hour 1080p recording stays around ~150–250 MB RAM instead of loading the entire
                file into memory.
              </li>
              <li>
                <span className="font-semibold text-zinc-200">Mobile games like Critical Ops:</span>{' '}
                Keep your screen recording in landscape 16:9 and use Grab Frame on your first
                kill/headshot icon—this locks ZNCC accuracy to your exact HUD scale and opacity.
              </li>
              <li>
                <span className="font-semibold text-zinc-200">Disable unused rules:</span>{' '}
                Unchecking rules you do not need (such as Death Screen) cuts per-frame CV time
                proportionally and speeds up full-video scans.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
