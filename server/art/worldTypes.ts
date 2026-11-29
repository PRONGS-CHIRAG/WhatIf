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

/** One separately drawn piece of a room scene, placed on the stage by the client. */
export interface SceneElement {
  /** short slug, unique within the room; the drawing lives at /world/scene-<room>-<id>.svg */
  id: string;
  label: string;
  /** one-subject F13 prompt, written once by the scene director and sent verbatim */
  prompt: string;
  /** back = on or against the far wall, mid = furniture standing on the floor, front = closest to the viewer */
  layer: 'back' | 'mid' | 'front';
  /** horizontal centre, % of stage width (0-100) */
  x: number;
  /** where the element's bottom edge sits, % of stage height from the top (wall/floor line is at 64) */
  baseY: number;
  /** drawn height, % of stage height */
  height: number;
}

export interface RoomScene {
  mood: string;
  wallColor: string;
  floorColor: string;
  accentColor: string;
  /** one paragraph describing the whole room as the player sees it */
  description: string;
  elements: SceneElement[];
}

/**
 * Written ONCE by the scene director (Gemini 4 Neon) and frozen: no reviewer,
 * revision or redraft ever changes these prompts. To get new prompts, delete
 * public/world/scenes.json on purpose.
 */
export interface WorldScenes {
  version: number;
  createdAt: string;
  model: string;
  frozen: true;
  rooms: Record<RoomId, RoomScene>;
  /** full-body character prompts with explicit facial features */
  characters: Record<NpcId, { prompt: string }>;
}
