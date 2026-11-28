import { useEffect, useState } from 'react';
import type { RoomId } from '../types/game';

/**
 * Room stage palettes chosen by the master art director (public/world/bible.json).
 * The F13 set pieces and cutouts are composited on these painted stages.
 */
export interface RoomPalette {
  wall: string;
  floor: string;
  accent: string;
}

const FALLBACK: Record<RoomId, RoomPalette> = {
  lobby: { wall: '#3B4A7A', floor: '#2A3152', accent: '#FBBF24' },
  breakroom: { wall: '#3F6B5C', floor: '#2C4A40', accent: '#F59E0B' },
  vp_office: { wall: '#6B4A7A', floor: '#46305A', accent: '#F472B6' },
  server_closet: { wall: '#2F5466', floor: '#1F3846', accent: '#34D399' },
  antechamber: { wall: '#4A5568', floor: '#2D3748', accent: '#F43F5E' },
  vault: { wall: '#5A4A2A', floor: '#3A2F1A', accent: '#FBBF24' },
};

let cached: Record<RoomId, RoomPalette> | null = null;
let inflight: Promise<Record<RoomId, RoomPalette>> | null = null;

function loadPalettes(): Promise<Record<RoomId, RoomPalette>> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetch('/world/bible.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((bible: { rooms?: Record<string, { wallColor?: string; floorColor?: string; accentColor?: string }> } | null) => {
        const out = { ...FALLBACK };
        for (const id of Object.keys(FALLBACK) as RoomId[]) {
          const room = bible?.rooms?.[id];
          if (room) {
            out[id] = {
              wall: room.wallColor || FALLBACK[id].wall,
              floor: room.floorColor || FALLBACK[id].floor,
              accent: room.accentColor || FALLBACK[id].accent,
            };
          }
        }
        cached = out;
        return out;
      })
      .catch(() => FALLBACK);
  }
  return inflight;
}

export function useRoomPalettes(): Record<RoomId, RoomPalette> {
  const [palettes, setPalettes] = useState<Record<RoomId, RoomPalette>>(cached ?? FALLBACK);
  useEffect(() => {
    let alive = true;
    void loadPalettes().then((p) => alive && setPalettes(p));
    return () => {
      alive = false;
    };
  }, []);
  return palettes;
}

/** Painted comic stage: wall gradient over a floor band, in the room's palette. */
export function stageBackground(p: RoomPalette): string {
  return `linear-gradient(180deg, ${p.wall} 0%, ${p.wall} 64%, ${p.floor} 64%, ${p.floor} 100%)`;
}
