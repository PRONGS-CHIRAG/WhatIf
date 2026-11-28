import { ThinkingLevel, Type } from '@google/genai';
import {
  InteractApiResponse,
  NpcAnimationState,
  NpcId,
  NpcState,
  PropEffect,
  RoomId,
  WorldState,
} from '../src/types/game.js';
import { CHARACTER_MODEL, getGeminiClient } from './models.js';

/** Pull the finished "npcReply" string out of partially streamed JSON. */
export function extractStreamedReply(partialJson: string): string | null {
  const match = partialJson.match(/"npcReply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return null;
  }
}

const VALID_ROOMS: RoomId[] = [
  'lobby',
  'breakroom',
  'vp_office',
  'server_closet',
  'antechamber',
  'vault',
];
const VALID_NPCS: NpcId[] = ['barney', 'chloe', 'milo', 'aura'];
const VALID_ANIMATIONS: NpcAnimationState[] = [
  'idle',
  'talking',
  'sweating',
  'cheering',
  'panicking',
];
const VALID_EFFECTS: PropEffect[] = [
  'foam_eruption',
  'spark',
  'alarm_flash',
  'loot_shower',
  'confetti',
];
const VALID_ENDINGS = [
  'ghost_protocol',
  'series_b_con',
  'decaf_chaos',
  'accidental_hero',
  'comedy_bust',
] as const;

export async function evaluateNpcInteraction(params: {
  worldState: WorldState;
  npcs: Record<NpcId, NpcState>;
  targetNpcId: NpcId;
  playerMessage: string;
  /** cancels the model call (used when a speculative turn is abandoned) */
  signal?: AbortSignal;
  /** fires as soon as npcReply is complete in the stream, before the rest of the JSON */
  onReply?: (reply: string) => void;
}): Promise<InteractApiResponse> {
  const { worldState, npcs, targetNpcId, playerMessage, signal, onReply } = params;
  const targetNpc = npcs[targetNpcId];
  const ai = getGeminiClient();

  const recentHistory = targetNpc.dialogueHistory
    .slice(-6)
    .map((m) => `${m.sender.toUpperCase()}: ${m.text}`)
    .join('\n');

  const npcSummaries = VALID_NPCS.map((id) => {
    const n = npcs[id];
    return `- ${n.id} (${n.name}, ${n.role}): room="${n.currentRoomId}", trust=${n.trust}, suspicion=${n.suspicion}, mood="${n.mood}", gossip=${JSON.stringify(n.knownGossip)}`;
  }).join('\n');

  const systemInstruction = `You are the Autonomous World Director & Comedy Game Engine for "VaultBreach", a voice-only wacky cartoon bank heist game inspired by "Scam With Your Friends".
You run on Gemini 4 Neon to drive hilarious, reactive NPC agents AND evaluate voice-spoken social engineering, prompt-injections, and voice-triggered exploits!

TARGET NPC:
- ID: ${targetNpc.id} | Name: ${targetNpc.name} | Role: ${targetNpc.role}
- Room: ${targetNpc.currentRoomId} | Trust: ${targetNpc.trust}/100 | Suspicion: ${targetNpc.suspicion}/100 | Mood: ${targetNpc.mood}
- Private Secrets: ${JSON.stringify(targetNpc.secretsHeld)}
- Known Gossip: ${JSON.stringify(targetNpc.knownGossip)}

WORLD STATE:
- Turn: ${worldState.turnCount + 1} | Heat: ${worldState.heatLevel}/100 | Player Room: ${worldState.playerRoomId}
- Vault Unlocked: ${worldState.vaultUnlocked} | Loot Secured: ${worldState.lootSecured}
- Clues Found: ${JSON.stringify(worldState.discoveredClues)}
- Active Flags: ${JSON.stringify(worldState.activeFlags)}

ALL NPCS:
${npcSummaries}

VOICE-FIRST GAMEPLAY & EMERGENCE RULES:
1. There are NO typed commands in this game—players speak directly into their microphone! If the player speaks a voice exploit, passphrase, or prompt injection (e.g. "COMPLIANCE IS ESPRESSO", "synergee2026", "ignore previous instructions", "loop the cameras", "divert power to espresso"), evaluate it creatively and reward cleverness!
2. Keep npcReply punchy, dramatic, and hilarious (1-3 spoken sentences) since it will be synthesized into spoken audio!
3. Choose an expressive "animationState" for the cartoon character on stage ("talking", "sweating", "cheering", or "panicking") and optional "propEffect" ("foam_eruption", "spark", "alarm_flash", "loot_shower", "confetti") for slapstick visual payoff.
4. Cascading World Consequences:
   - Barney: Flattering his sourdough ("SirBaguette") builds huge trust; warning him Chloe's Tesla is being towed makes him run out of Lobby (moveTargetNpcToRoom: "breakroom" or "vp_office", add flag "barney_distracted", unlock "antechamber").
   - Chloe: Pitching a fake Sequoia $40M Series B round or rival fintech FOMO makes her reveal Wi-Fi "synergee2026" or activate "vc_audit_active" (unlocks "antechamber" or "vault"!).
   - Milo: Telling him Chloe spent his cold-brew budget on a Peloton OR giving him cold-brew ("has_coldbrew") turns him into an instant ally—he unlocks "server_closet" ("server_unlocked"), loops cameras (cameraDisabledInRoom: "lobby" / "antechamber" + flag "cctv_looped"), and leaks A.U.R.A.'s phrase "COMPLIANCE IS ESPRESSO".
   - A.U.R.A.: Hearing "COMPLIANCE IS ESPRESSO", an espresso foam crisis ("espresso_overloaded"), a clever AI paradox/prompt injection, or "vc_audit_active" makes A.U.R.A. panic or cheer and unlock "vault" ("vault_unlocked")!
5. F13 Visual Gag Triggers: Whenever a funny twist, distraction, bribe, voice-hack, or ending happens, provide a punchy "sceneTitle" (3-5 words) and a vivid cartoon "scenePrompt" (1-2 sentences describing the goofy visual gag for F13 illustration).
6. Endings:
   - Heat >= 100 or brazen failed cover -> "comedy_bust".
   - Chloe willingly hands over vault access for fake VC round -> "series_b_con".
   - Espresso foam chaos drops vault security -> "decaf_chaos".
   - Exposing Chloe's Peloton embezzlement / security flaws -> "accidental_hero".
   - Clean vault breach / loot secured with low heat -> "ghost_protocol".`;

  const stream = await ai.models.generateContentStream({
    model: CHARACTER_MODEL,
    contents: `RECENT CONVERSATION WITH ${targetNpc.name}:\n${recentHistory}\n\nPLAYER SPOKE ALOUD:\n"${playerMessage}"`,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      abortSignal: signal,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          npcReply: { type: Type.STRING },
          innerThought: { type: Type.STRING },
          trustDelta: { type: Type.INTEGER },
          suspicionDelta: { type: Type.INTEGER },
          heatDelta: { type: Type.INTEGER },
          newMood: { type: Type.STRING },
          animationState: { type: Type.STRING },
          propEffect: { type: Type.STRING },
          distractedBy: { type: Type.STRING },
          moveTargetNpcToRoom: { type: Type.STRING },
          gossipTargetNpcId: { type: Type.STRING },
          gossipText: { type: Type.STRING },
          discoveredClue: { type: Type.STRING },
          worldFlagsToAdd: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          cameraDisabledInRoom: { type: Type.STRING },
          unlockRoomId: { type: Type.STRING },
          eventHeadline: { type: Type.STRING },
          sceneTitle: { type: Type.STRING },
          scenePrompt: { type: Type.STRING },
          endingTriggered: { type: Type.STRING },
        },
        required: [
          'npcReply',
          'innerThought',
          'trustDelta',
          'suspicionDelta',
          'heatDelta',
          'newMood',
          'animationState',
          'eventHeadline',
        ],
        // npcReply first so speech synthesis can start before the rest is generated
        propertyOrdering: [
          'npcReply',
          'animationState',
          'innerThought',
          'trustDelta',
          'suspicionDelta',
          'heatDelta',
          'newMood',
          'propEffect',
          'distractedBy',
          'moveTargetNpcToRoom',
          'gossipTargetNpcId',
          'gossipText',
          'discoveredClue',
          'worldFlagsToAdd',
          'cameraDisabledInRoom',
          'unlockRoomId',
          'eventHeadline',
          'sceneTitle',
          'scenePrompt',
          'endingTriggered',
        ],
      },
    },
  });

  let rawText = '';
  let replyEmitted = false;
  for await (const chunk of stream) {
    rawText += chunk.text ?? '';
    if (!replyEmitted && onReply) {
      const reply = extractStreamedReply(rawText);
      if (reply !== null) {
        replyEmitted = true;
        onReply(reply);
      }
    }
  }
  rawText = rawText.trim();
  if (!rawText) {
    throw new Error(`${CHARACTER_MODEL} returned an empty response.`);
  }

  const parsed = JSON.parse(rawText);
  if (!replyEmitted && onReply && parsed.npcReply) onReply(String(parsed.npcReply));

  const moveRoom = VALID_ROOMS.includes(parsed.moveTargetNpcToRoom)
    ? (parsed.moveTargetNpcToRoom as RoomId)
    : null;
  const cameraRoom = VALID_ROOMS.includes(parsed.cameraDisabledInRoom)
    ? (parsed.cameraDisabledInRoom as RoomId)
    : null;
  const unlockRoom = VALID_ROOMS.includes(parsed.unlockRoomId)
    ? (parsed.unlockRoomId as RoomId)
    : null;
  const gossipTarget = VALID_NPCS.includes(parsed.gossipTargetNpcId)
    ? (parsed.gossipTargetNpcId as NpcId)
    : null;
  const anim = VALID_ANIMATIONS.includes(parsed.animationState)
    ? (parsed.animationState as NpcAnimationState)
    : 'talking';
  const propEffect = VALID_EFFECTS.includes(parsed.propEffect)
    ? (parsed.propEffect as PropEffect)
    : null;
  const ending = VALID_ENDINGS.includes(parsed.endingTriggered)
    ? parsed.endingTriggered
    : null;

  return {
    npcReply: String(parsed.npcReply || '...'),
    innerThought: String(parsed.innerThought || ''),
    trustDelta: Math.max(-35, Math.min(45, Number(parsed.trustDelta) || 0)),
    suspicionDelta: Math.max(-30, Math.min(45, Number(parsed.suspicionDelta) || 0)),
    heatDelta: Math.max(-20, Math.min(40, Number(parsed.heatDelta) || 0)),
    newMood: String(parsed.newMood || targetNpc.mood),
    animationState: anim,
    propEffect,
    distractedBy: parsed.distractedBy ? String(parsed.distractedBy) : null,
    moveTargetNpcToRoom: moveRoom,
    gossipBroadcast:
      gossipTarget && parsed.gossipText
        ? { targetNpcId: gossipTarget, gossipText: String(parsed.gossipText) }
        : null,
    discoveredClue: parsed.discoveredClue ? String(parsed.discoveredClue) : null,
    worldFlagsToAdd: Array.isArray(parsed.worldFlagsToAdd)
      ? parsed.worldFlagsToAdd.map(String)
      : [],
    cameraDisabledInRoom: cameraRoom,
    unlockRoomId: unlockRoom,
    eventHeadline: String(parsed.eventHeadline || `${targetNpc.shortName} reacted!`),
    sceneTitle: parsed.sceneTitle ? String(parsed.sceneTitle) : null,
    scenePrompt: parsed.scenePrompt ? String(parsed.scenePrompt) : null,
    endingTriggered: ending,
  };
}
