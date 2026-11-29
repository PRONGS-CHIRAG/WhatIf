import fs from 'fs';
import path from 'path';
import { Schema, ThinkingLevel, Type } from '@google/genai';
import { CHARACTER_PROFILES } from '../../src/data/characters.js';
import { INITIAL_NPCS } from '../../src/data/bankScenario.js';
import type { NpcId, RoomId } from '../../src/types/game.js';
import { ART_DIRECTOR_MODEL, getGeminiClient } from '../models.js';
import { describeGameForArt, NPC_IDS, ROOM_IDS } from './artDirector.js';
import { loadBible } from './worldBuilder.js';
import { F13_RULEBOOK } from './f13Rules.js';
import type { RoomScene, SceneElement, WorldScenes } from './worldTypes.js';

/**
 * Scene director (Gemini 4 Neon). In ONE call it writes every room as a full
 * scene (a reception desk with a receptionist, a carpet, waiting chairs, a
 * plant, wall art, lights...) built from separately drawn F13 pieces, plus a
 * face-detailed prompt for every character.
 *
 * The result is written once to public/world/scenes.json and frozen. Nothing
 * in the pipeline rewrites it: the prompts go to F13 word for word.
 */

export const SCENES_FILE = path.resolve(process.cwd(), 'public/world/scenes.json');

export function loadScenes(): WorldScenes | null {
  try {
    return JSON.parse(fs.readFileSync(SCENES_FILE, 'utf8')) as WorldScenes;
  } catch {
    return null;
  }
}


const STAGE_LAYOUT = `HOW A ROOM SCENE IS BUILT
F13 draws ONE subject per request, so a room is assembled from many separately drawn pieces that the game layers on a painted stage:
- The stage is a wide 16:7 panel. A wall colour fills the top 64% and a floor colour the bottom 36%. The wall/floor line is at baseY = 64.
- Each element is drawn alone, then placed by its horizontal centre x (0-100, % of stage width), its bottom edge baseY (% of stage height from the top) and its height (% of stage height).
- layer "back": things on or against the far wall (windows, wall art, clocks, shelving units, wall lights, a counter against the wall). Wall-hung items have baseY 20-55; items standing against the wall have baseY 64-68.
- layer "mid": furniture standing on the floor in the middle distance (a reception desk, a sofa, a table, chairs, a plant, a person seated at a desk). baseY 70-88.
- layer "front": items closest to the viewer (a rug or carpet seen from the front, a low coffee table, a bin, a floor sign stand). baseY 90-100.
- Height guide for a believable scale: a standing adult is about 55, a desk about 28, a chair about 24, a large potted plant about 35, a wall painting about 18, a ceiling-hung light about 14 (baseY about 22).
- The eight cast characters are NOT part of the scene. They are drawn separately and stand in the front strip between x 20 and x 80 with their feet at the bottom edge, about 55 tall. Keep the centre foreground (x 30-70, baseY above 88) free of tall items so the cast stays visible; put tall furniture at the sides or against the back wall.
- Elements may overlap a little, as real furniture does. Spread them across the whole width so the room feels full, not a single object in the middle.`;

const SCENE_SYSTEM = `You are the Scene Director of "VaultBreach". You write the prompts that make each room look like a real, fully furnished place (an actual bank lobby, an actual staff kitchen, an actual executive office), never a single object floating on a coloured background. These prompts are written ONCE and used exactly as you write them, so be thorough and precise.

${F13_RULEBOOK}

OVERRIDES FOR SCENE ELEMENTS
- Rules 7 and 16 describe a single prompt. You are not writing one prompt per room: you write 8-12 element prompts per room, and the full room comes from composing them. Each element is one subject.
- An element may be an unnamed background person (a receptionist seated at a computer, a customer reading a magazine on a waiting chair, a clerk at a counter). Describe them as ONE person with their furniture as their pose context ("a receptionist in a white blouse seated at a wooden reception desk typing on a computer, front view"), never as two people. Background people must not resemble the cast: different outfits and colours from every cast model sheet. Always give background people a clearly visible face with eyes, eyebrows, nose, mouth and ears.
- Describe each element from the front, with its material, colours and state, so it matches the room's palette.

${STAGE_LAYOUT}`;

function scenesSchema(): Schema {
  const element: Schema = {
    type: Type.OBJECT,
    properties: {
      id: { type: Type.STRING, description: 'short lowercase slug, unique within the room, e.g. reception_desk' },
      label: { type: Type.STRING },
      prompt: { type: Type.STRING, description: 'one-sentence F13 prompt for this single element, 12-40 words, front view' },
      layer: { type: Type.STRING, enum: ['back', 'mid', 'front'] },
      x: { type: Type.NUMBER },
      baseY: { type: Type.NUMBER },
      height: { type: Type.NUMBER },
    },
    required: ['id', 'label', 'prompt', 'layer', 'x', 'baseY', 'height'],
    propertyOrdering: ['id', 'label', 'layer', 'x', 'baseY', 'height', 'prompt'],
  };
  const rooms: Record<string, Schema> = {};
  for (const id of ROOM_IDS) {
    rooms[id] = {
      type: Type.OBJECT,
      properties: {
        description: { type: Type.STRING, description: 'what the whole room looks like, as one paragraph' },
        mood: { type: Type.STRING },
        wallColor: { type: Type.STRING, description: 'hex like #A1B2C3' },
        floorColor: { type: Type.STRING, description: 'hex like #A1B2C3' },
        accentColor: { type: Type.STRING, description: 'hex like #A1B2C3' },
        elements: { type: Type.ARRAY, items: element },
      },
      required: ['description', 'mood', 'wallColor', 'floorColor', 'accentColor', 'elements'],
      propertyOrdering: ['description', 'mood', 'wallColor', 'floorColor', 'accentColor', 'elements'],
    };
  }
  const characters: Record<string, Schema> = {};
  for (const id of NPC_IDS) {
    characters[id] = {
      type: Type.OBJECT,
      properties: { prompt: { type: Type.STRING } },
      required: ['prompt'],
    };
  }
  return {
    type: Type.OBJECT,
    properties: {
      rooms: { type: Type.OBJECT, properties: rooms, required: ROOM_IDS },
      characters: { type: Type.OBJECT, properties: characters, required: NPC_IDS },
    },
    required: ['rooms', 'characters'],
    propertyOrdering: ['rooms', 'characters'],
  };
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'item';
}

/** Ask Neon for every room scene and character prompt in one call. Does not write anything. */
export async function writeWorldScenes(): Promise<WorldScenes> {
  const bible = loadBible();
  const castSheets = NPC_IDS.map((id) => {
    const n = INITIAL_NPCS[id];
    const p = CHARACTER_PROFILES[id];
    const key = bible?.characters?.[id]?.visualKey ?? '';
    return `- ${id}: ${n.name}, ${p.age}, ${p.gender}. Model sheet: ${key}`;
  }).join('\n');

  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: ART_DIRECTOR_MODEL,
    contents: `${describeGameForArt()}

CAST MODEL SHEETS (keep every trait; these people are drawn separately, never inside a room scene)
${castSheets}

${bible?.artDirection ? `EXISTING ART DIRECTION: ${bible.artDirection}\n` : ''}
YOUR TASK
1. rooms: for each of the six rooms, design the WHOLE room as a real place, with 8-12 elements spread across the full stage width and all three layers. Be broad: furniture, fixtures, flooring, wall decoration, lighting, everyday clutter, and at least one unnamed background person in every public or staff room (not the vault). Examples of the level of completeness wanted:
   - lobby: a long reception desk with a receptionist seated at a computer, a patterned carpet runner, two or three waiting chairs, a low table with magazines, a large potted plant, a wall clock, framed artwork or a bank-logo-free wall panel, pendant ceiling lights, a velvet-rope queue stand, a customer waiting.
   - breakroom: the big espresso machine on a kitchen counter, wall cabinets, a fridge, a round table with chairs, a sofa, a water cooler, a pinboard, a staff member making tea.
   - and equally complete versions for the manager's office, the server closet, the security ante-chamber and the vault.
   Also pick wall/floor/accent hex colours (mid-tone, not near-white, not near-black) and write a one-paragraph description of the whole room.
2. characters: a full-body prompt for each cast member: their model sheet traits verbatim, plus an explicit, clearly visible face: eye colour and eyes, eyebrows, nose, mouth with an expression that fits their personality, and both ears (or ears visible beside the hair). End with "standing, full body, front view".
Every prompt: one sentence, concrete physical things only, no style words, no text or signs, follows the F13 rules.`,
    config: {
      systemInstruction: SCENE_SYSTEM,
      thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
      responseMimeType: 'application/json',
      responseSchema: scenesSchema(),
    },
  });

  const raw = JSON.parse(response.text || '{}') as {
    rooms?: Partial<Record<RoomId, Partial<RoomScene>>>;
    characters?: Partial<Record<NpcId, { prompt?: string }>>;
  };
  if (!raw.rooms || !raw.characters) throw new Error('Scene director returned no rooms or characters.');

  const rooms = {} as Record<RoomId, RoomScene>;
  for (const id of ROOM_IDS) {
    const r = raw.rooms[id];
    if (!r?.elements?.length) throw new Error(`Scene director skipped room ${id}.`);
    const seen = new Set<string>();
    const elements: SceneElement[] = [];
    for (const e of r.elements) {
      if (!e?.prompt) continue;
      let eid = slug(e.id || e.label || 'item');
      while (seen.has(eid)) eid = `${eid}_2`;
      seen.add(eid);
      const layer = e.layer === 'back' || e.layer === 'front' ? e.layer : 'mid';
      elements.push({
        id: eid,
        label: String(e.label || eid),
        prompt: String(e.prompt).trim(),
        layer,
        x: clamp(e.x, 0, 100, 50),
        baseY: clamp(e.baseY, 10, 100, layer === 'back' ? 64 : layer === 'front' ? 96 : 80),
        height: clamp(e.height, 4, 70, 25),
      });
    }
    if (elements.length < 6) throw new Error(`Scene director gave room ${id} only ${elements.length} elements; a full scene needs 8-12.`);
    rooms[id] = {
      description: String(r.description || ''),
      mood: String(r.mood || ''),
      wallColor: /^#[0-9a-f]{6}$/i.test(String(r.wallColor)) ? String(r.wallColor) : '#3B4A7A',
      floorColor: /^#[0-9a-f]{6}$/i.test(String(r.floorColor)) ? String(r.floorColor) : '#2A3152',
      accentColor: /^#[0-9a-f]{6}$/i.test(String(r.accentColor)) ? String(r.accentColor) : '#FBBF24',
      elements,
    };
  }
  const characters = {} as Record<NpcId, { prompt: string }>;
  for (const id of NPC_IDS) {
    const p = raw.characters[id]?.prompt;
    if (!p) throw new Error(`Scene director skipped character ${id}.`);
    characters[id] = { prompt: String(p).trim() };
  }
  return {
    version: Date.now(),
    createdAt: new Date().toISOString(),
    model: ART_DIRECTOR_MODEL,
    frozen: true,
    rooms,
    characters,
  };
}

/**
 * The frozen scenes: written by Neon on the first call only. If scenes.json
 * exists it is returned as-is and Neon is never asked again.
 */
export async function getOrWriteScenes(log: (l: string) => void = console.log): Promise<WorldScenes> {
  const existing = loadScenes();
  if (existing) {
    log(`using frozen scene prompts from ${path.relative(process.cwd(), SCENES_FILE)} (written ${existing.createdAt} by ${existing.model})`);
    return existing;
  }
  log(`scene director (${ART_DIRECTOR_MODEL}) is writing every room scene and character prompt — one call, written once…`);
  const scenes = await writeWorldScenes();
  // wx: never overwrite, even if another process wrote it meanwhile
  fs.writeFileSync(SCENES_FILE, JSON.stringify(scenes, null, 2), { flag: 'wx' });
  log(`frozen: ${path.relative(process.cwd(), SCENES_FILE)}`);
  return scenes;
}
