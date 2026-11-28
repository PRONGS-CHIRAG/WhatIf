import React, { useState } from 'react';
import { KeyRound, Phone, Radio, Zap } from 'lucide-react';
import { NpcId, NpcState, RoomId, WorldState } from '../types/game';
import type { TurnLatency, VoicePhase } from '../hooks/useLiveVoice';
import { VoiceCube } from './VoiceCube';

interface VoiceControlDeckProps {
  npcs: Record<NpcId, NpcState>;
  selectedNpcId: NpcId;
  playerRoomId: RoomId;
  worldState: WorldState;
  voicePhase: VoicePhase;
  micLevel: number;
  partialTranscript: string;
  /** a scripted (non-voice) line is being processed */
  isBusy: boolean;
  speakingNpcId: NpcId | null;
  lastTranscript: string;
  latency: TurnLatency | null;
  onSelectNpc: (npcId: NpcId) => void;
  onToggleVoice: () => void;
}

export const VoiceControlDeck: React.FC<VoiceControlDeckProps> = ({
  npcs,
  selectedNpcId,
  playerRoomId,
  worldState,
  voicePhase,
  micLevel,
  partialTranscript,
  isBusy,
  speakingNpcId,
  lastTranscript,
  latency,
  onSelectNpc,
  onToggleVoice,
}) => {
  const npcList = Object.values(npcs);
  const targetNpc = npcs[selectedNpcId];
  const isInSameRoom = targetNpc.currentRoomId === playerRoomId;
  const isOnPhone = targetNpc.currentRoomId === null;
  const [portraitFailed, setPortraitFailed] = useState<Record<string, boolean>>({});

  const speakerName = speakingNpcId ? npcs[speakingNpcId].shortName : targetNpc.shortName;
  const cubeLabel =
    voicePhase === 'listening' || voicePhase === 'hearing'
      ? 'Send now (Space)'
      : voicePhase === 'speaking'
        ? `Interrupt ${speakerName} and talk (Space)`
        : voicePhase === 'thinking'
          ? `${targetNpc.shortName} is thinking`
          : `Talk to ${targetNpc.shortName} (Space)`;

  const statusLine = (() => {
    switch (voicePhase) {
      case 'connecting':
        return 'Opening mic...';
      case 'listening':
        return `Listening — talk to ${targetNpc.shortName}`;
      case 'hearing':
        return 'Hearing you...';
      case 'thinking':
        return `${targetNpc.shortName} is thinking...`;
      case 'speaking':
        return `${speakerName} is talking — click to interrupt`;
      default:
        return isBusy ? `${targetNpc.shortName} is thinking...` : `Click the cube or press Space to talk to ${targetNpc.shortName}`;
    }
  })();

  const statusTone =
    voicePhase === 'listening' || voicePhase === 'hearing'
      ? 'text-rose-300'
      : voicePhase === 'thinking'
        ? 'text-violet-300'
        : voicePhase === 'speaking'
          ? 'text-emerald-300'
          : 'text-amber-200';

  const detailLine =
    (voicePhase === 'listening' || voicePhase === 'hearing' || voicePhase === 'thinking') && partialTranscript
      ? `“${partialTranscript}”`
      : voicePhase === 'listening'
        ? 'Just speak — it sends when you stop.'
        : lastTranscript
          ? `You said: “${lastTranscript}”`
          : 'No typing needed. Talk, listen, and notice what each person believes.';

  return (
    <section className="comic-card flex flex-col gap-4 rounded-2xl bg-[#1E2742] p-4 lg:flex-row lg:items-center lg:justify-between">
      {/* Left: Target NPC Switcher (Tab to cycle) */}
      <div className="flex flex-col gap-2 lg:w-[34%]">
        <div className="flex items-center justify-between text-xs font-bold text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>Talk Target [Tab]</span>
          </span>
          <span className="text-[11px] text-slate-400">
            {isOnPhone ? 'Phone Call' : isInSameRoom ? 'Face-to-Face' : 'Intercom Link'}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {npcList.map((candidate) => {
            const active = candidate.id === selectedNpcId;
            const here = candidate.currentRoomId === playerRoomId;
            const offsite = candidate.currentRoomId === null;
            return (
              <button
                key={candidate.id}
                type="button"
                onClick={() => onSelectNpc(candidate.id)}
                className={`comic-btn flex flex-col items-center rounded-xl p-1.5 text-center ${
                  active
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-[#161D31] text-slate-200 hover:bg-[#232E4D]'
                }`}
              >
                {portraitFailed[candidate.id] ? (
                  <span
                    className="flex h-9 w-9 items-center justify-center rounded-lg border-2 border-slate-950 bg-[#2B3A67] font-display text-xs font-extrabold text-amber-200"
                    aria-hidden="true"
                  >
                    {candidate.shortName.slice(0, 2)}
                  </span>
                ) : (
                  <img
                    src={candidate.portraitUrl}
                    alt={candidate.name}
                    onError={() => setPortraitFailed((prev) => ({ ...prev, [candidate.id]: true }))}
                    className="h-9 w-9 rounded-lg border-2 border-slate-950 bg-[#2B3A67] object-cover object-top"
                  />
                )}
                <span className="mt-1 w-full truncate text-[11px] font-extrabold">
                  {candidate.shortName}
                </span>
                <span
                  className={`text-[9px] font-semibold ${
                    active ? 'text-slate-900' : here ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {offsite ? (
                    <span className="inline-flex items-center gap-0.5">
                      <Phone className="h-2.5 w-2.5" aria-hidden="true" />
                      Phone
                    </span>
                  ) : here ? (
                    'In Room'
                  ) : (
                    candidate.currentRoomId?.replace('_', ' ')
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Voice cube (click or Space) — listens, detects end of turn, character answers aloud */}
      <div className="flex flex-1 items-center justify-center gap-4 border-y-2 border-[#0F172A] py-3 lg:border-x-2 lg:border-y-0 lg:px-5 lg:py-0">
        <VoiceCube
          phase={voicePhase}
          micLevel={micLevel}
          disabled={(isBusy && voicePhase === 'idle') || Boolean(worldState.endingReached)}
          label={cubeLabel}
          onClick={onToggleVoice}
        />

        <div className="flex min-w-0 max-w-sm flex-1 flex-col gap-1 text-xs" aria-live="polite">
          <p className={`font-extrabold ${statusTone}`}>{statusLine}</p>
          <p className="min-h-[1.25rem] truncate text-slate-300">{detailLine}</p>
          {latency && latency.commitToFirstAudioMs !== null && voicePhase === 'idle' && (
            <p className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500">
              <Zap className="h-3 w-3" aria-hidden="true" />
              <span>
                voice reply {(latency.commitToFirstAudioMs / 1000).toFixed(1)}s after sending
                {latency.overseerCalls > 0 ? ' · overseer consulted' : ''}
              </span>
            </p>
          )}
        </div>
      </div>

      {/* Right: Spoken Passphrases & Clues Inventory */}
      <div className="flex flex-col gap-1.5 lg:w-[28%]">
        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Voice Clues &amp; Intel ({worldState.discoveredClues.length})</span>
        </div>
        {worldState.discoveredClues.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-300">
            Use room props <span className="font-mono-tabular text-amber-300">[1–4]</span> or
            talk to staff and family to uncover what they know.
          </p>
        ) : (
          <ul className="max-h-20 space-y-1 overflow-y-auto pr-1 text-[11px] font-medium text-emerald-300">
            {worldState.discoveredClues.map((clue, idx) => (
              <li key={idx} className="truncate">
                • {clue}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
