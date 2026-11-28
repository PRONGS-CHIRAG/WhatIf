import React from 'react';
import { RotateCcw, Film } from 'lucide-react';
import { ENDINGS } from '../data/bankScenario';
import { EndingId, StoryboardFrame } from '../types/game';

interface EndingModalProps {
  endingId: EndingId;
  turnCount: number;
  heatLevel: number;
  latestScene: StoryboardFrame;
  onViewStoryboard: () => void;
  onPlayAgain: () => void;
}

export const EndingModal: React.FC<EndingModalProps> = ({
  endingId,
  turnCount,
  heatLevel,
  latestScene,
  onViewStoryboard,
  onPlayAgain,
}) => {
  const ending = ENDINGS[endingId];
  const isBust = endingId === 'comedy_bust';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Heist Ending: ${ending.title}`}
    >
      <div className="comic-card w-full max-w-2xl overflow-hidden rounded-2xl bg-[#FFFDF5] text-slate-950">
        <div
          className={`border-b-2 border-[#0F172A] px-6 py-4 ${
            isBust ? 'bg-rose-500 text-white' : 'bg-amber-400 text-slate-950'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-extrabold">
            <span>{ending.toneTag}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{turnCount} Turns</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">Heat {heatLevel}%</span>
          </div>
          <h2 className="mt-1 font-display text-2xl font-extrabold">{ending.title}</h2>
          <p className="text-xs font-semibold opacity-90">{ending.subtitle}</p>
        </div>

        <div className="space-y-4 p-6">
          <div className="aspect-video w-full overflow-hidden rounded-xl border-2 border-[#0F172A] bg-slate-900">
            {latestScene.imageUrl ? (
              <img
                src={latestScene.imageUrl}
                alt={latestScene.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : latestScene.svgMarkup ? (
              <div
                className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:object-cover"
                dangerouslySetInnerHTML={{ __html: latestScene.svgMarkup }}
              />
            ) : null}
          </div>

          <p className="text-sm font-semibold leading-relaxed text-slate-900">
            {ending.summary}
          </p>
          <p className="rounded-xl border-2 border-[#0F172A] bg-amber-50 p-3 text-xs italic leading-relaxed text-slate-700">
            {ending.epilogue}
          </p>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onViewStoryboard}
              className="comic-btn inline-flex items-center gap-1.5 rounded-xl bg-slate-200 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-slate-300"
            >
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View Comic Strip</span>
            </button>
            <button
              type="button"
              onClick={onPlayAgain}
              className="comic-btn inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Play Again</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
