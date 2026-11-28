import React from 'react';
import { Mic, Square, KeyRound, Radio, Loader2 } from 'lucide-react';
import { NpcId, NpcState, RoomId, WorldState } from '../types/game';

interface VoiceControlDeckProps {
  npcs: Record<NpcId, NpcState>;
  selectedNpcId: NpcId;
  playerRoomId: RoomId;
  worldState: WorldState;
  isRecording: boolean;
  micLevel: number;
  isProcessingVoice: boolean;
  speakingNpcId: NpcId | null;
  lastTranscript: string;
  onSelectNpc: (npcId: NpcId) => void;
  onToggleRecording: () => void;
}

export const VoiceControlDeck: React.FC<VoiceControlDeckProps> = ({
  npcs,
  selectedNpcId,
  playerRoomId,
  worldState,
  isRecording,
  micLevel,
  isProcessingVoice,
  speakingNpcId,
  lastTranscript,
  onSelectNpc,
  onToggleRecording,
}) => {
  const npcList = Object.values(npcs);
  const targetNpc = npcs[selectedNpcId];
  const isInSameRoom = targetNpc.currentRoomId === playerRoomId;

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
            {isInSameRoom ? 'Face-to-Face' : 'Intercom Link'}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {npcList.map((candidate) => {
            const active = candidate.id === selectedNpcId;
            const here = candidate.currentRoomId === playerRoomId;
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
                <img
                  src={candidate.portraitUrl}
                  alt={candidate.name}
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 rounded-lg border-2 border-slate-950 object-cover"
                />
                <span className="mt-1 w-full truncate text-[11px] font-extrabold">
                  {candidate.shortName}
                </span>
                <span
                  className={`text-[9px] font-semibold ${
                    active ? 'text-slate-900' : here ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {here ? 'In Room' : candidate.currentRoomId.replace('_', ' ')}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Giant Tap-to-Talk Gradium Mic Control (Spacebar) */}
      <div className="flex flex-1 flex-col items-center justify-center gap-2 border-y-2 border-[#0F172A] py-3 lg:border-x-2 lg:border-y-0 lg:px-5 lg:py-0">
        <button
          type="button"
          disabled={isProcessingVoice || Boolean(worldState.endingReached)}
          onClick={onToggleRecording}
          className={`comic-btn flex w-full max-w-sm items-center justify-center gap-3 rounded-2xl px-6 py-3.5 text-sm font-extrabold transition-colors disabled:opacity-50 ${
            isRecording
              ? 'bg-rose-500 text-white hover:bg-rose-400'
              : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
          }`}
        >
          {isProcessingVoice ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Gradium &amp; Neon Thinking...</span>
            </>
          ) : isRecording ? (
            <>
              <Square className="h-5 w-5 fill-current" aria-hidden="true" />
              <span>Tap or Press Space to Send Voice</span>
            </>
          ) : (
            <>
              <Mic className="h-5 w-5" aria-hidden="true" />
              <span>Tap or Press [Space] to Speak to {targetNpc.shortName}</span>
            </>
          )}
        </button>

        {/* Live Voice Waveform / Status */}
        <div className="flex w-full max-w-sm items-center justify-between gap-3 text-xs">
          {isRecording ? (
            <div className="flex flex-1 items-center gap-2">
              <span className="font-semibold text-rose-300">Listening</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full border border-slate-950 bg-[#0B1020]">
                <div
                  className="h-full bg-rose-400 transition-all duration-75"
                  style={{ width: `${Math.max(12, micLevel)}%` }}
                />
              </div>
            </div>
          ) : speakingNpcId ? (
            <p className="w-full text-center font-semibold text-emerald-300">
              {npcs[speakingNpcId].shortName} is speaking aloud...
            </p>
          ) : lastTranscript ? (
            <p className="w-full truncate text-center text-slate-300">
              You said: <span className="font-semibold text-amber-200">“{lastTranscript}”</span>
            </p>
          ) : (
            <p className="w-full text-center text-slate-400">
              No typing needed—bluff, bribe, gossip, or speak voice exploits aloud!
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
            Poke room props <span className="font-mono-tabular text-amber-300">[1–4]</span> or
            sweet-talk staff to uncover secret voice passphrases.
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
