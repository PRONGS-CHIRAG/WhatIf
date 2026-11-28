import { Schema, ThinkingLevel, Type } from '@google/genai';
import { ENDINGS, INITIAL_NPCS, INITIAL_ROOMS, STORY_STARTERS } from '../../src/data/bankScenario.js';
import { CHARACTER_PROFILES } from '../../src/data/characters.js';
import type { NpcId, RoomId } from '../../src/types/game.js';
import { ART_DIRECTOR_MODEL, getGeminiClient } from '../models.js';
import { F13_RULEBOOK } from './f13Rules.js';
import type { WorldBible } from './worldTypes.js';

/**
 * Master art director (Gemini 4 Neon). It reads the whole game design and
 * plans every picture in the world, then turns live story beats into F13
 * prompts. It never draws anything itself: F13 draws, this agent directs.
 */

export const NPC_IDS = Object.keys(INITIAL_NPCS) as NpcId[];
export const ROOM_IDS = Object.keys(INITIAL_ROOMS) as RoomId[];
export const PROP_IDS = ROOM_IDS.flatMap((r) => INITIAL_ROOMS[r].props.map((p) => p.id));

const RENDER_LAYER = `HOW THE GAME TURNS F13 PIECES INTO A CARTOON WORLD
- Every F13 drawing is shown as a die-cut sticker with a thick dark-ink outline and a hard drop shadow, so all art shares one cartoon finish.
- Each room is a painted comic stage: a wall colour and a floor colour (which you choose), with the room's F13 set piece standing on the floor line.
- Characters are full-body cutouts standing on that stage; they bob, wobble and shake with CSS animation.
- Props are small sticker icons pinned in the room; they must read clearly at 64px.
- Live gag panels composite ONE new F13 subject over the painted room, with up to two character cutouts beside it.
So the richness comes from composition, colour and consistent character design, and every prompt you write must describe only concrete physical things.`;

/** The complete game design in plain text, so the director understands the world it is drawing. */
export function describeGameForArt(): string {
  const npcs = NPC_IDS.map((id) => {
    const n = INITIAL_NPCS[id];
    const p = CHARACTER_PROFILES[id];
    const where = n.currentRoomId ? `Works in ${n.currentRoomId}` : `Off-site: ${n.offsiteLocation}`;
    return `- ${id}: ${n.name}, ${p.age}, ${p.gender}, "${n.role}". ${where}. Personality: ${p.personality.join(', ')}. Interests: ${p.interests.join(', ')}. Opening line: "${n.dialogueHistory[0]?.text ?? ''}"`;
  }).join('\n');
  const rooms = ROOM_IDS.map((id) => {
    const r = INITIAL_ROOMS[id];
    const props = r.props.map((p) => `${p.id} ("${p.label}": ${p.comedyTooltip})`).join('; ');
    return `- ${id}: ${r.name} [${r.securityLevel}]. ${r.description} Props: ${props || 'none'}`;
  }).join('\n');
  const endings = Object.values(ENDINGS)
    .map((e) => `- ${e.title}: ${e.summary}`)
    .join('\n');
  const starters = STORY_STARTERS.map((s) => `- ${s.title}: ${s.description}`).join('\n');
  return `GAME: "VaultBreach" — a voice-only, entirely fictional heist simulation. The player talks their way into the Meridian Trust bank branch by social engineering eight believable characters (five bank staff, three family members reached by phone), then slips into the vault.
Tone: grounded, witty heist drama with warm humour; characters are real people, not caricatures; never violent.

CHARACTERS
${npcs}

ROOMS
${rooms}

ENDINGS
${endings}

STORY OPENINGS
${starters}`;
}

const HEX = '^#[0-9A-Fa-f]{6}$';

function bibleSchema(): Schema {
  const promptObj = (description: string): Schema => ({
    type: Type.OBJECT,
    properties: { prompt: { type: Type.STRING, description } },
    required: ['prompt'],
  });
  const characters: Record<string, Schema> = {};
  for (const id of NPC_IDS) {
    characters[id] = {
      type: Type.OBJECT,
      properties: {
        visualKey: {
          type: Type.STRING,
          description: 'Concrete physical traits (build, hair, facial hair, outfit and colours, signature item). Reused verbatim whenever this character is drawn.',
        },
        prompt: { type: Type.STRING, description: 'Full-body F13 prompt for the standing cutout, front view.' },
      },
      required: ['visualKey', 'prompt'],
      propertyOrdering: ['visualKey', 'prompt'],
    };
  }
  const rooms: Record<string, Schema> = {};
  for (const id of ROOM_IDS) {
    rooms[id] = {
      type: Type.OBJECT,
      properties: {
        wallColor: { type: Type.STRING, pattern: HEX },
        floorColor: { type: Type.STRING, pattern: HEX },
        accentColor: { type: Type.STRING, pattern: HEX },
        mood: { type: Type.STRING },
        prompt: { type: Type.STRING, description: "F13 prompt for the room's defining set piece, seen from the front." },
      },
      required: ['wallColor', 'floorColor', 'accentColor', 'mood', 'prompt'],
      propertyOrdering: ['mood', 'wallColor', 'floorColor', 'accentColor', 'prompt'],
    };
  }
  const props: Record<string, Schema> = {};
  for (const id of PROP_IDS) props[id] = promptObj('F13 prompt for this prop as one clear object.');
  return {
    type: Type.OBJECT,
    properties: {
      artDirection: { type: Type.STRING },
      characters: { type: Type.OBJECT, properties: characters, required: NPC_IDS },
      rooms: { type: Type.OBJECT, properties: rooms, required: ROOM_IDS },
      props: { type: Type.OBJECT, properties: props, required: PROP_IDS },
      keyArt: promptObj('F13 prompt for the game title emblem: one iconic object that sums up the heist.'),
      openingScene: promptObj('F13 prompt for the opening storyboard panel subject.'),
    },
    required: ['artDirection', 'characters', 'rooms', 'props', 'keyArt', 'openingScene'],
    propertyOrdering: ['artDirection', 'characters', 'rooms', 'props', 'keyArt', 'openingScene'],
  };
}

const DIRECTOR_SYSTEM = `You are the Master Art Director of "VaultBreach". You understand the whole game and you design its visual world: a cartoony but rich, coherent, deliberately designed world, never a pile of random AI pictures.
All pictures are drawn by the F13 Espresso renderer from the prompts you write. Write every prompt for what F13 can actually do.

${F13_RULEBOOK}

${RENDER_LAYER}`;

function isHex(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

/** Plan the whole world once: art direction, character model sheets, room stages, props. */
export async function createWorldBible(): Promise<WorldBible> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: ART_DIRECTOR_MODEL,
    contents: `${describeGameForArt()}

YOUR TASK
Design the world bible for this game.
1. artDirection: 3-5 sentences on the overall look: palette logic, how each room's colours tell the player where they are and how secure it is (warm public lobby to cold, gleaming vault), and how the characters contrast.
2. characters: for each character a visualKey of concrete physical traits only: body build, age, hair, facial hair, outfit with specific colours, one signature held item that shows their personality (e.g. Richard with a luxury watch or golf club, Alex with a laptop, Margaret with a crossword). Give each character a distinct silhouette and signature colour so they are never confused. Match each character's stated age and gender; elderly characters look dignified, never caricatured. Then a full-body prompt: "<visualKey>, standing, full body, front view".
3. rooms: for each room pick wall/floor/accent hex colours that work behind the cutouts (mid-tone, not near-white, not near-black, enough contrast against dark ink), a one-line mood, and a prompt for the ONE defining set piece seen from the front (lobby: the security podium or marble entrance; breakroom: the giant espresso machine on its counter; vault: the round vault door, etc.).
4. props: for each prop, a prompt for one clear, iconic object that matches the prop's description and reads at small size.
5. keyArt: one iconic object that sums up the heist (e.g. a round bank vault door with a coffee cup on top).
6. openingScene: one subject for the opening panel, tied to Jamie greeting visitors at the lobby front desk.
Every prompt: one sentence, concrete physical details only, no style words, follows the F13 rules.`,
    config: {
      systemInstruction: DIRECTOR_SYSTEM,
      thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
      responseMimeType: 'application/json',
      responseSchema: bibleSchema(),
    },
  });

  const raw = JSON.parse(response.text || '{}') as Partial<WorldBible>;
  if (!raw.characters || !raw.rooms || !raw.props || !raw.keyArt || !raw.openingScene) {
    throw new Error('Art director returned an incomplete world bible.');
  }
  for (const id of ROOM_IDS) {
    const room = raw.rooms[id];
    if (!room) throw new Error(`Art director skipped room ${id}.`);
    if (!isHex(room.wallColor)) room.wallColor = '#2B3A67';
    if (!isHex(room.floorColor)) room.floorColor = '#1B2340';
    if (!isHex(room.accentColor)) room.accentColor = '#FBBF24';
  }
  for (const id of NPC_IDS) if (!raw.characters[id]) throw new Error(`Art director skipped character ${id}.`);
  for (const id of PROP_IDS) if (!raw.props[id]) throw new Error(`Art director skipped prop ${id}.`);

  return {
    version: Date.now(),
    createdAt: new Date().toISOString(),
    model: ART_DIRECTOR_MODEL,
    artDirection: String(raw.artDirection || ''),
    characters: raw.characters as WorldBible['characters'],
    rooms: raw.rooms as WorldBible['rooms'],
    props: raw.props as WorldBible['props'],
    keyArt: raw.keyArt,
    openingScene: raw.openingScene,
  };
}

/** Short summary of the bible that both agents get as context for single prompts. */
export function bibleBrief(bible: WorldBible): string {
  const chars = NPC_IDS.map((id) => `- ${id}: ${bible.characters[id].visualKey}`).join('\n');
  return `ART DIRECTION: ${bible.artDirection}
CHARACTER MODEL SHEETS (reuse these traits verbatim whenever a character is drawn):
${chars}`;
}

/** Master rewrites one prompt after the reviewer (or F13) rejected it. */
export async function reviseAssetPrompt(params: {
  bible: WorldBible;
  assetLabel: string;
  purpose: string;
  prompt: string;
  issues: string[];
  castIds?: NpcId[];
}): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: ART_DIRECTOR_MODEL,
    contents: `${bibleBrief(params.bible)}

ASSET: ${params.assetLabel}
PURPOSE: ${params.purpose}
COMPOSITED CUTOUTS: ${params.castIds?.length ? `${params.castIds.join(', ')} (already placed in the panel; never draw them in this subject)` : 'none'}
YOUR PREVIOUS PROMPT: "${params.prompt}"
REVIEWER ISSUES:
${params.issues.map((i) => `- ${i}`).join('\n')}

Rewrite the prompt so it fixes every issue and still serves the purpose. Return JSON.`,
    config: {
      systemInstruction: DIRECTOR_SYSTEM,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: { prompt: { type: Type.STRING } },
        required: ['prompt'],
      },
    },
  });
  const parsed = JSON.parse(response.text || '{}') as { prompt?: string };
  return String(parsed.prompt || params.prompt).trim();
}

export interface SceneDirection {
  prompt: string;
  /** characters shown as cutouts beside the F13 subject (never the subject itself) */
  castIds: NpcId[];
  purpose: string;
}

/**
 * Turn a live story beat (the character engine's scene brief) into one F13
 * prompt plus a composition: which character cutouts stand beside it.
 */
export async function directScene(params: {
  bible: WorldBible;
  title: string;
  brief: string;
  roomId: RoomId;
  focusNpcId?: NpcId | null;
}): Promise<SceneDirection> {
  const ai = getGeminiClient();
  const room = INITIAL_ROOMS[params.roomId];
  const response = await ai.models.generateContent({
    model: ART_DIRECTOR_MODEL,
    contents: `${bibleBrief(params.bible)}

LIVE STORY BEAT
Title: "${params.title}"
Brief from the game engine: ${params.brief}
Room: ${room?.name ?? params.roomId} (${room?.description ?? ''})
Character the player was talking to: ${params.focusNpcId ?? 'none'}

Direct one comic panel for this beat. The panel = the painted room + ONE F13 subject + up to two character cutouts from the cast (their sprites already exist).
- Choose the single subject that best lands the joke. Usually the gag object in its funny state (e.g. "a chrome espresso machine overflowing with huge clouds of white milk foam"). If the joke is about a character's reaction, the subject can be that character using their visualKey traits plus the pose or held item — then do NOT also list them in castIds.
- castIds: 0-2 characters (${NPC_IDS.join(', ')}) who should stand beside the subject.
- purpose: one sentence saying what the panel must show.`,
    config: {
      systemInstruction: DIRECTOR_SYSTEM,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          purpose: { type: Type.STRING },
          prompt: { type: Type.STRING },
          castIds: { type: Type.ARRAY, items: { type: Type.STRING, enum: NPC_IDS } },
        },
        required: ['purpose', 'prompt', 'castIds'],
        propertyOrdering: ['purpose', 'prompt', 'castIds'],
      },
    },
  });
  const parsed = JSON.parse(response.text || '{}') as { prompt?: string; castIds?: string[]; purpose?: string };
  const castIds = Array.from(new Set((parsed.castIds ?? []).filter((id): id is NpcId => NPC_IDS.includes(id as NpcId)))).slice(0, 2);
  if (!parsed.prompt) throw new Error('Art director returned no scene prompt.');
  return { prompt: parsed.prompt.trim(), castIds, purpose: String(parsed.purpose || params.brief) };
}
