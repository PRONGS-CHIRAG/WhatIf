import React from 'react';
import type { VoicePhase } from '../hooks/useLiveVoice';

interface VoiceCubeProps {
  phase: VoicePhase;
  micLevel: number;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}

const FACE_COLORS: Record<VoicePhase, { front: string; side: string; top: string }> = {
  idle: { front: '#FBBF24', side: '#D97706', top: '#FDE68A' },
  connecting: { front: '#FBBF24', side: '#D97706', top: '#FDE68A' },
  listening: { front: '#FB7185', side: '#E11D48', top: '#FECDD3' },
  hearing: { front: '#FB7185', side: '#E11D48', top: '#FECDD3' },
  thinking: { front: '#A78BFA', side: '#7C3AED', top: '#DDD6FE' },
  speaking: { front: '#34D399', side: '#059669', top: '#A7F3D0' },
};

const SIZE = 30; // px edge
const HALF = SIZE / 2;

/**
 * Small 3D cube that is the whole voice control:
 *   idle → click to listen · listening → click to send now ·
 *   thinking → the character is composing · speaking → click to interrupt.
 */
export const VoiceCube: React.FC<VoiceCubeProps> = ({ phase, micLevel, disabled, label, onClick }) => {
  const colors = FACE_COLORS[phase];
  const live = phase === 'listening' || phase === 'hearing';
  const pulse = live ? 1 + Math.min(micLevel, 100) / 260 : 1;
  const spinClass =
    phase === 'thinking' || phase === 'connecting'
      ? 'voice-cube-spin-fast'
      : phase === 'speaking'
        ? 'voice-cube-wobble'
        : 'voice-cube-spin';

  const face = (transform: string, background: string) => (
    <span
      className="absolute inset-0 rounded-[5px] border-2 border-slate-950"
      style={{ transform, background }}
    />
  );

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="group relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl outline-none focus-visible:ring-4 focus-visible:ring-amber-300/60 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {live && (
        <span
          aria-hidden="true"
          className="absolute inset-1 rounded-2xl bg-rose-500/25 transition-transform duration-75"
          style={{ transform: `scale(${1 + Math.min(micLevel, 100) / 120})` }}
        />
      )}
      {live && <span aria-hidden="true" className="voice-cube-ring absolute inset-0 rounded-2xl border-2 border-rose-400" />}
      <span
        aria-hidden="true"
        className="relative block transition-transform duration-100 group-hover:scale-110 group-active:scale-95"
        style={{ width: SIZE, height: SIZE, perspective: 220, transform: `scale(${pulse})` }}
      >
        <span
          className={`absolute inset-0 block ${spinClass}`}
          style={{ transformStyle: 'preserve-3d' }}
        >
          {face(`translateZ(${HALF}px)`, colors.front)}
          {face(`rotateY(180deg) translateZ(${HALF}px)`, colors.front)}
          {face(`rotateY(90deg) translateZ(${HALF}px)`, colors.side)}
          {face(`rotateY(-90deg) translateZ(${HALF}px)`, colors.side)}
          {face(`rotateX(90deg) translateZ(${HALF}px)`, colors.top)}
          {face(`rotateX(-90deg) translateZ(${HALF}px)`, colors.side)}
        </span>
      </span>
    </button>
  );
};
