import React, { useState } from 'react';
import { StoryboardFrame } from '../types/game';
import { INITIAL_NPCS, worldArt } from '../data/bankScenario';
import { stageBackground, useRoomPalettes } from '../hooks/useWorldArt';

/**
 * A comic panel composited entirely from F13 art: the painted room stage
 * (art-director palette + faded room set piece), the F13 gag subject in
 * front, and up to two character cutouts beside it.
 */
interface ScenePanelProps {
  frame: StoryboardFrame;
  /** compact = thumbnail: no cast, thinner outlines */
  compact?: boolean;
  className?: string;
}

export const ScenePanel: React.FC<ScenePanelProps> = ({
  frame,
  compact = false,
  className = '',
}) => {
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const palettes = useRoomPalettes();
  const palette = palettes[frame.roomId] ?? palettes.lobby;
  const cast = compact ? [] : (frame.castIds ?? []).filter((id) => INITIAL_NPCS[id]).slice(0, 2);
  const ink = compact ? 'f13-ink-sm' : 'f13-ink';
  const hide = (key: string) => () => setFailed((prev) => ({ ...prev, [key]: true }));

  return (
    <div
      className={`relative h-full w-full overflow-hidden ${className}`}
      style={{ background: stageBackground(palette) }}
    >
      <div className="stage-halftone absolute inset-0" aria-hidden="true" />

      {!failed.room && (
        <img
          src={worldArt(`room-${frame.roomId}`)}
          alt=""
          aria-hidden="true"
          onError={hide('room')}
          className="absolute bottom-[30%] left-1/2 h-[58%] w-auto max-w-none -translate-x-1/2 object-contain opacity-30"
        />
      )}

      {frame.imageUrl && !failed.subject && (
        <img
          src={frame.imageUrl}
          alt={frame.title}
          onError={hide('subject')}
          className={`absolute left-1/2 top-1/2 h-[84%] w-auto max-w-[80%] -translate-x-1/2 -translate-y-1/2 object-contain ${ink}`}
        />
      )}

      {cast.map((id, i) =>
        failed[id] ? null : (
          <img
            key={id}
            src={worldArt(`npc-${id}`)}
            alt={INITIAL_NPCS[id].shortName}
            onError={hide(id)}
            className={`absolute bottom-0 h-[68%] w-auto object-contain ${ink} ${
              i === 0 ? 'left-[-4%]' : 'right-[-4%] -scale-x-100'
            }`}
          />
        )
      )}

      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px]"
        style={{ background: palette.accent }}
        aria-hidden="true"
      />
    </div>
  );
};
