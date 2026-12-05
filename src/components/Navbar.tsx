import React from 'react';

export type AppView = 'home' | 'studio';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView, sectionId?: string) => void;
  onQuickUpload: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeView,
  onNavigate,
  onQuickUpload,
}) => {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#09090B]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-8 px-6">
        {/* Zone 1: Single wordmark element */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FF5420]"
        >
          FlareClip
        </button>

        {/* Zone 2: 4 clean single-line text navigation links */}
        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-400"
        >
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className={`cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white hover:underline underline-offset-8 decoration-[#FF5420] ${
              activeView === 'home' ? 'text-white' : ''
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className={`cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white hover:underline underline-offset-8 decoration-[#FF5420] ${
              activeView === 'studio' ? 'text-white' : ''
            }`}
          >
            CV Studio
          </button>
          <button
            type="button"
            onClick={() => onNavigate('home', 'explore-clips')}
            className="cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white hover:underline underline-offset-8 decoration-[#FF5420]"
          >
            Explore Clips
          </button>
          <button
            type="button"
            onClick={() => onNavigate('home', 'game-presets')}
            className="cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white hover:underline underline-offset-8 decoration-[#FF5420]"
          >
            Game Presets
          </button>
          <button
            type="button"
            onClick={() => onNavigate('home', 'guide')}
            className="cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white hover:underline underline-offset-8 decoration-[#FF5420]"
          >
            Guide
          </button>
        </nav>

        {/* Zone 3: Single primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={activeView === 'studio' ? onQuickUpload : () => onNavigate('studio')}
            className="rounded-lg bg-[#FF5420] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#FF6B3D] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5420]"
          >
            {activeView === 'studio' ? 'Upload Video' : 'Open Studio'}
          </button>
        </div>
      </div>
    </header>
  );
};
