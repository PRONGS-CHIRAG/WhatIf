import React from 'react';

interface TopBarProps {
  activeSection: 'stage' | 'storyboard' | 'endings';
  onNavigate: (section: 'stage' | 'storyboard' | 'endings' | 'briefing') => void;
  onNewHeist: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSection,
  onNavigate,
  onNewHeist,
}) => {
  return (
    <header className="w-full border-b-2 border-[#0F172A] bg-[#101627] px-6 py-3">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('stage');
          }}
          className="font-display text-xl font-extrabold tracking-tight text-amber-300 whitespace-nowrap shrink-0"
        >
          VaultBreach
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-300">
          <button
            type="button"
            onClick={() => onNavigate('stage')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeSection === 'stage'
                ? 'border-b-2 border-amber-400 text-amber-300'
                : 'hover:text-white'
            }`}
          >
            Heist Stage
          </button>
          <button
            type="button"
            onClick={() => onNavigate('storyboard')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeSection === 'storyboard'
                ? 'border-b-2 border-amber-400 text-amber-300'
                : 'hover:text-white'
            }`}
          >
            Comic Strip
          </button>
          <button
            type="button"
            onClick={() => onNavigate('endings')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeSection === 'endings'
                ? 'border-b-2 border-amber-400 text-amber-300'
                : 'hover:text-white'
            }`}
          >
            Endings
          </button>
          <button
            type="button"
            onClick={() => onNavigate('briefing')}
            className="whitespace-nowrap shrink-0 pb-0.5 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            Story Starters
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onNewHeist}
            className="comic-btn whitespace-nowrap shrink-0 rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
          >
            New Heist
          </button>
        </div>
      </div>
    </header>
  );
};
