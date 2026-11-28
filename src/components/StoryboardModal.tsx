import React from 'react';
import { X, CheckCircle2, Lock } from 'lucide-react';
import { ENDINGS } from '../data/bankScenario';
import { EndingId, StoryboardFrame } from '../types/game';

interface StoryboardModalProps {
  mode: 'storyboard' | 'endings';
  frames: StoryboardFrame[];
  unlockedEndings: EndingId[];
  onClose: () => void;
}

export const StoryboardModal: React.FC<StoryboardModalProps> = ({
  mode,
  frames,
  unlockedEndings,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'storyboard' ? 'Heist Comic Strip' : 'Emergent Endings'}
    >
      <div className="comic-card flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[#161D31]">
        <div className="flex items-center justify-between border-b-2 border-[#0F172A] bg-[#101627] px-6 py-4">
          <div>
            <h2 className="font-display text-xl font-extrabold text-amber-300">
              {mode === 'storyboard'
                ? 'Heist Comic Strip (F13 Scene Reel)'
                : 'Emergent Endings Gallery'}
            </h2>
            <p className="text-xs text-slate-300">
              {mode === 'storyboard'
                ? `${frames.length} cartoon panels captured from this run`
                : `${unlockedEndings.length} of ${Object.keys(ENDINGS).length} endings unlocked`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="comic-btn rounded-xl bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-6">
          {mode === 'storyboard' ? (
            <div className="grid gap-5 md:grid-cols-2">
              {frames.map((frame, index) => (
                <article
                  key={frame.id}
                  className="comic-card overflow-hidden rounded-2xl bg-[#FFFDF5] text-slate-950"
                >
                  <div className="aspect-video w-full overflow-hidden border-b-2 border-[#0F172A] bg-slate-900">
                    {frame.imageUrl ? (
                      <img
                        src={frame.imageUrl}
                        alt={frame.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : frame.svgMarkup ? (
                      <div
                        className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:object-cover"
                        dangerouslySetInnerHTML={{ __html: frame.svgMarkup }}
                      />
                    ) : null}
                  </div>
                  <div className="p-4">
                    <div className="mb-1 flex items-center gap-2 text-xs font-bold text-slate-600">
                      <span className="font-mono-tabular">Panel {index + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">Turn {frame.turn}</span>
                      <span aria-hidden="true">·</span>
                      <span>{frame.sourceEngine === 'f13' ? 'F13 Visuals' : 'Live Vector'}</span>
                    </div>
                    <h3 className="font-display text-base font-extrabold text-slate-950">
                      {frame.title}
                    </h3>
                    <p className="mt-1 text-xs font-medium leading-relaxed text-slate-700">
                      {frame.caption}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {Object.values(ENDINGS).map((ending) => {
                const isUnlocked = unlockedEndings.includes(ending.id);
                return (
                  <div
                    key={ending.id}
                    className={`comic-card rounded-2xl p-5 ${
                      isUnlocked
                        ? 'bg-[#FFFDF5] text-slate-950'
                        : 'bg-[#1E2742] text-slate-300 opacity-85'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between text-xs font-bold">
                      <span className={isUnlocked ? 'text-amber-600' : 'text-amber-300'}>
                        {ending.toneTag}
                      </span>
                      {isUnlocked ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Unlocked
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          Locked
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-extrabold">{ending.title}</h3>
                    <p className="text-xs opacity-75">{ending.subtitle}</p>
                    <p className="mt-3 text-xs leading-relaxed">
                      {isUnlocked
                        ? ending.summary
                        : 'Try a new voice bluff, espresso sabotage, or A.U.R.A. prompt injection to unlock this ending.'}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
