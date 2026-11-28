import type { NpcId, RoomId } from '../../src/types/game.js';

export interface CharacterDesign {
  /** concrete physical traits reused verbatim whenever this character is drawn */
  visualKey: string;
  prompt: string;
}

export interface RoomDesign {
  wallColor: string;
  floorColor: string;
  accentColor: string;
  /** one line on how the painted stage should feel */
  mood: string;
  prompt: string;
}

/** The master art director's plan for the whole world. */
export interface WorldBible {
  version: number;
  createdAt: string;
  model: string;
  artDirection: string;
  characters: Record<NpcId, CharacterDesign>;
  rooms: Record<RoomId, RoomDesign>;
  props: Record<string, { prompt: string }>;
  keyArt: { prompt: string };
  openingScene: { prompt: string };
}

export interface ReviewRound {
  prompt: string;
  verdict: 'approve' | 'revise';
  score: number;
  issues: string[];
  revisedPrompt?: string;
  /** the reviewer's prediction of what F13 will actually draw from this prompt */
  predictedDrawing?: string;
}

/** Audit trail for one prompt: what the master wrote and what the reviewer said. */
export interface ReviewTrail {
  reviewerModel: string;
  rounds: ReviewRound[];
  /** where the prompt sent to F13 came from */
  finalSource: 'master' | 'master_revision' | 'reviewer_fix';
  finalPrompt: string;
}

export type WorldAssetKind = 'character' | 'room' | 'prop' | 'key_art' | 'scene';

export interface WorldAssetRecord {
  id: string;
  kind: WorldAssetKind;
  file: string;
  url: string;
  review: ReviewTrail;
  f13Ms: number;
  generatedAt: string;
}

export interface WorldManifest {
  bibleVersion: number;
  assets: Record<string, WorldAssetRecord>;
}
