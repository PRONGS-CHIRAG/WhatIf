import React from 'react';
import { Keyboard, Mic, Play, ShieldAlert, X } from 'lucide-react';
import { GAME_ICON_IMAGE, STORY_STARTERS } from '../data/bankScenario';
import { StoryStarter } from '../types/game';
import { PWAInstallButton } from './PWAInstallButton';

interface BriefingModalProps {
  onSelectStarter: (starter: StoryStarter) => void;
  onStartMission: () => void;
  onClose: () => void;
}

export const BriefingModal: React.FC<BriefingModalProps> = ({
  onSelectStarter,
  onStartMission,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="VaultBreach Title Screen and Story Starters"
    >
      <div className="comic-card w-full max-w-4xl overflow-hidden rounded-2xl bg-[#161D31]">
        <div className="flex items-center justify-between border-b-2 border-[#0F172A] bg-[#101627] px-6 py-4">
          <div className="flex items-center gap-3">
            <img
              src={GAME_ICON_IMAGE}
              alt="VaultBreach emblem"
              className="h-11 w-11 rounded-xl border-2 border-slate-950 bg-amber-300 object-contain p-0.5"
            />
            <div>
              <h2 className="font-display text-2xl font-extrabold text-amber-300">
                VaultBreach: Voice Heist Caper
              </h2>
              <p className="text-xs text-slate-300">
                No typing · Gradium real-time voice · 8 autonomous characters · F13 live scenes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close briefing"
              className="comic-btn rounded-xl bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-5 p-6">
          <div className="grid gap-3 rounded-xl border-2 border-[#0F172A] bg-[#1E2742] p-4 text-xs text-slate-200 sm:grid-cols-2">
            <div className="flex items-start gap-2.5">
              <Mic className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <p>
                <strong>Voice-Only Gameplay:</strong> Press <strong>Space</strong> or tap the cube to
                talk. Five bank staff and three family members (by phone) all answer in their own
                voice, and each one thinks differently.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <Keyboard className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <p>
                <strong>Desktop Controls:</strong> <strong>A / D</strong> or Arrows walk rooms ·{' '}
                <strong>1–4</strong> use room props · <strong>Tab</strong> switches who you talk to ·{' '}
                <strong>M</strong> mutes audio.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartMission}
            className="comic-card group flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-rose-500/20 to-amber-400/15 p-4 text-left hover:from-rose-500/30"
          >
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border-2 border-slate-950 bg-rose-500 text-white shadow-[0_4px_0_#0F172A]">
              <ShieldAlert className="h-6 w-6" />
            </span>
            <div className="flex-1">
              <p className="text-xs font-extrabold text-rose-300">Guided Training Mission · NEW</p>
              <h3 className="font-display text-lg font-extrabold text-white">
                Operation Kill Chain — learn 7 attack vectors
              </h3>
              <p className="mt-0.5 text-xs text-slate-300">
                Play the attacker through pretexting, phishing, a USB drop, a voice deepfake, AI-agent
                manipulation and more — each ends with the defense that stops it.
              </p>
            </div>
            <span className="comic-btn hidden rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 sm:inline-flex">
              Start
            </span>
          </button>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {STORY_STARTERS.map((starter) => (
              <div
                key={starter.id}
                className="comic-card flex flex-col justify-between rounded-2xl bg-[#FFFDF5] p-4 text-slate-950"
              >
                <div>
                  <p className="text-xs font-extrabold text-amber-600">{starter.angle}</p>
                  <h3 className="mt-1 font-display text-lg font-extrabold text-slate-950">
                    {starter.title}
                  </h3>
                  <p className="mt-2 text-xs font-medium leading-relaxed text-slate-700">
                    {starter.description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectStarter(starter)}
                  className="comic-btn mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Start Heist</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
