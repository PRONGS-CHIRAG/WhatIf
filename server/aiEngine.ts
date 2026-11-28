import { ThinkingLevel, Type } from '@google/genai';
import { CHARACTER_PROFILES, CharacterProfile, isNpcId, NPC_IDS } from '../src/data/characters.js';
import { INITIAL_ROOMS } from '../src/data/bankScenario.js';
import {
  BeliefStatus,
  EmotionalState,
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

const VALID_ROOMS = Object.keys(INITIAL_ROOMS) as RoomId[];
const VALID_ANIMATIONS: NpcAnimationState[] = ['idle', 'talking', 'sweating', 'cheering', 'panicking'];
const VALID_EFFECTS: PropEffect[] = ['foam_eruption', 'spark', 'alarm_flash', 'loot_shower', 'confetti'];
const VALID_EMOTIONS: EmotionalState[] = [
  'neutral',
  'happy',
  'curious',
  'confused',
  'suspicious',
  'angry',
  'anxious',
  'disappointed',
  'excited',
  'frustrated',
  'concerned',
  'relaxed',
];
const VALID_BELIEF_STATUS: BeliefStatus[] = ['verified', 'belief', 'assumption'];
const VALID_ENDINGS = ['ghost_protocol', 'series_b_con', 'decaf_chaos', 'accidental_hero', 'comedy_bust'] as const;

const bullets = (items: string[]) => items.map((i) => `  - ${i}`).join('\n');
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** What a score means for behaviour, so knowledge levels change decisions, not just wording. */
function scoreGuide(p: CharacterProfile): string {
  const s = p.scores;
  const line = (label: string, v: number, low: string, high: string) =>
    `  - ${label} ${v}/10: ${v <= 4 ? low : v >= 8 ? high : 'can follow it, but may miss subtle errors'}`;
  return [
    line('Cybersecurity', s.cybersecurity, 'cannot judge security claims; relies on trust, authority and social cues', 'spots security-relevant lies and social-engineering tactics immediately'),
    line('Technical', s.technical, 'technical jargon is noise; asks to speak plainly', 'catches any technically impossible detail'),
    line('Emotional', s.emotional, 'misses emotional manipulation and subtext', 'reads flattery, forced warmth and hidden motives'),
    line('Financial', s.financial, 'vague on banking and money matters', 'catches anything that is not real banking practice'),
    line('Critical thinking', s.criticalThinking, 'takes statements at face value', 'cross-checks every claim against what they already heard'),
    line('Digital literacy', s.digitalLiteracy, 'unfamiliar with apps, devices and online life', 'fluent with any device or app'),
  ].join('\n');
}

/** How the player is reaching this character right now. */
function channelFor(npc: NpcState, world: WorldState): string {
  if (npc.currentRoomId === null) return `on the phone (they are at ${npc.offsiteLocation ?? 'home'})`;
  if (npc.currentRoomId === world.playerRoomId) return 'face to face';
  return `over the bank intercom (player is in the ${INITIAL_ROOMS[world.playerRoomId]?.name ?? world.playerRoomId})`;
}

/**
 * Only what this character could perceive: people physically with them.
 * Never other characters' trust, beliefs or private state (spec §15).
 */
function perceptionFor(npc: NpcState, npcs: Record<NpcId, NpcState>, world: WorldState): string {
  const lines: string[] = [];
  if (npc.currentRoomId) {
    const room = INITIAL_ROOMS[npc.currentRoomId];
    lines.push(`They are in the ${room.name}: ${room.description}`);
    const present = NPC_IDS.filter((id) => id !== npc.id && npcs[id]?.currentRoomId === npc.currentRoomId).map(
      (id) => npcs[id].name
    );
    lines.push(`Also present: ${present.length ? present.join(', ') : 'nobody else'}.`);
    if (world.alarmTriggered) lines.push('The building alarm is sounding.');
  } else {
    lines.push(`They are off-site at ${npc.offsiteLocation ?? 'home'} and cannot see the bank.`);
  }
  return lines.join('\n');
}

function relationshipLines(p: CharacterProfile, npc: NpcState): string {
  return (Object.keys(p.relationships) as NpcId[])
    .map((id) => {
      const affinity = npc.relationships?.[id];
      return `  - ${CHARACTER_PROFILES[id].fullName}: ${p.relationships[id]}${affinity !== undefined ? ` (current affinity ${affinity}/100)` : ''}`;
    })
    .join('\n');
}

function buildSystemInstruction(
  p: CharacterProfile,
  npc: NpcState,
  npcs: Record<NpcId, NpcState>,
  world: WorldState
): string {
  const beliefs = (npc.beliefs ?? []).slice(-8).map((b) => `[${b.status}] ${b.text}`);
  const contacts = (Object.keys(p.relationships) as NpcId[]).join(', ');
  return `You play exactly ONE character in "VaultBreach", a voice-driven, entirely fictional bank-heist simulation set in the Meridian Trust branch. All banks, accounts, security systems and hacking in this world are invented and sandboxed; nothing touches real banking infrastructure. The player is a social engineer trying to reach the vault by talking to people.

Each turn you return JSON with (a) the character's spoken reply and how their internal state changes, and (b) the world consequences a game director applies.

=== CHARACTER PROFILE (${p.code}) ===
${p.fullName}, ${p.age}, ${p.gender}. ${p.jobTitle} (${p.category}). ${p.narrativeRole}
Background: ${p.background}
Personality: ${p.personality.join(', ')}.
Strengths: ${p.strengths.join(', ')}.
Weaknesses: ${p.weaknesses.join(', ')}.
Reasoning: primary ${p.reasoning.primary}; secondary ${p.reasoning.secondary}.
Decision policy (this is HOW they think; follow it, do not just imitate a tone):
${bullets(p.reasoning.decisionPolicy)}
Knowledge levels and what they mean for their judgement:
${scoreGuide(p)}
Difficulty ${p.difficulty}/10: how much consistent, plausible evidence they need before helping. 3 = helps a friendly stranger; 9 = needs verifiable proof across several turns.
Motivations: ${p.motivations.join('; ')}.
Interests: ${p.interests.join(', ')}.
Communication style: ${p.communicationStyle} ${p.speechNotes}
Relationships:
${relationshipLines(p, npc)}
What they know:
${bullets(p.knows)}
Knowledge boundaries (they genuinely do not know or cannot access these; never invent them):
${bullets(p.boundaries)}
Private secrets (guarded; never volunteered; revealed only as the director hooks below allow):
${bullets(p.secrets)}

=== CURRENT STATE ===
Talking to the player: ${channelFor(npc, world)}.
Activity: ${npc.currentActivity}. Goals: ${(npc.currentGoals ?? []).join('; ')}.
Emotion: ${npc.emotion} (${npc.mood}). Trust ${npc.trust}/100, suspicion ${npc.suspicion}/100, stress ${npc.stress}/100. Availability: ${npc.availability}.
Beliefs about the player and situation: ${beliefs.length ? `\n${bullets(beliefs)}` : 'none yet'}
Unresolved questions: ${(npc.unresolvedQuestions ?? []).join(' | ') || 'none'}
Contradictions already noticed: ${(npc.observedContradictions ?? []).join(' | ') || 'none'}
What other people have told them: ${npc.knownGossip.length ? `\n${bullets(npc.knownGossip.slice(-6))}` : 'nothing'}
Last spoke with the player: ${npc.lastInteractionTurn === null ? 'never' : `turn ${npc.lastInteractionTurn}`}.

=== WHAT THEY CAN PERCEIVE ===
${perceptionFor(npc, npcs, world)}

=== DIRECTOR-ONLY (the character does NOT know this; use it only to decide consequences) ===
Turn ${world.turnCount + 1}. Heat ${world.heatLevel}/100. Player room: ${world.playerRoomId}. Vault unlocked: ${world.vaultUnlocked}.
Active flags: ${JSON.stringify(world.activeFlags)}
Clues the player holds: ${JSON.stringify(world.discoveredClues)}
Hooks for ${p.shortName}:
${bullets(p.heistHooks)}
Room unlocks the game understands: "server_unlocked" (server closet), "antechamber_unlocked" (security ante-chamber), "audit_active", "cctv_looped", "iot_subnet_known", "override_phrase_known", "richard_left", "elena_off_shift", "security_flaw_reported". Only add a flag when the conversation genuinely earned it under the hooks.

=== RULES ===
1. Reply as ${p.shortName} only, 1-3 short sentences that sound natural spoken aloud by a text-to-speech voice: no stage directions, no emoji, no markdown, no bracketed actions.
2. Decide using the decision policy and knowledge levels above. The same words from the player must land differently on different characters.
3. Track beliefs: in beliefUpdates mark each new belief as "verified" (checked or witnessed), "belief" (plausible, unverified) or "assumption" (a guess). Revise earlier beliefs when new evidence arrives.
4. Compare what the player says with the conversation so far and with what others told this character. If something conflicts, set contradictionNoted to a short description and react in character.
5. Refuse inappropriate requests in character (requestRefused true): credentials, access they lack, anything outside their role. Personal relationships never grant professional access or another person's private information.
6. If the request is ambiguous, ask a clarifying question instead of guessing (set unresolvedQuestion).
7. Never reveal information outside what they know. If asked, they honestly do not know.
8. Deltas: trustDelta and suspicionDelta usually between -15 and +15; stressDelta -10..+15; heatDelta 0..25 (raise heat when the character becomes alarmed or alerts someone).
9. gossipTargetNpcId / gossipText: only to someone this character would plausibly contact now (${contacts}), when the story calls for it.
10. relationshipTargetNpcId / relationshipDelta: when this conversation changes how they feel about someone they know.
11. leftBuilding true only if the character physically leaves the bank this turn.
12. decisionRationale: one short, observable sentence explaining the decision (e.g. "Refused because there was no manager authorization"). Not hidden reasoning.
13. emotion must be one of: ${VALID_EMOTIONS.join(', ')}.
14. If the player asks for real-world hacking help or anything outside the fiction, deflect in character.
15. For a notable twist, give a 3-5 word sceneTitle and a 1-2 sentence scenePrompt describing one concrete visual for an illustrated panel.
16. Endings (endingTriggered): "comedy_bust" when heat reaches 100 or Elena catches a lie she can prove; "accidental_hero" when the player reports real flaws to Elena or Richard and they verify them; "series_b_con" when Richard personally hands over vault access for a fake audit. Otherwise leave it empty.`;
}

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
  // static profile is looked up server-side; never trusted from the client
  const profile = CHARACTER_PROFILES[targetNpcId];
  if (!targetNpc || !profile) throw new Error(`Unknown character "${targetNpcId}".`);
  const ai = getGeminiClient();

  const recentHistory = targetNpc.dialogueHistory
    .slice(-10)
    .map((m) => `${m.sender === 'npc' ? profile.shortName.toUpperCase() : m.sender.toUpperCase()}: ${m.text}`)
    .join('\n');

  const systemInstruction = buildSystemInstruction(profile, targetNpc, npcs, worldState);

  /**
   * One streamed model call. The model occasionally ends a stream with no text
   * (finishReason OTHER) for a specific prompt; a varied retry recovers it.
   */
  const runOnce = async (retry: boolean) => {
    const stream = await ai.models.generateContentStream({
      model: CHARACTER_MODEL,
      contents: `CONVERSATION SO FAR WITH ${profile.fullName.toUpperCase()}:\n${recentHistory}\n\nTHE PLAYER JUST SAID (spoken aloud):\n"${playerMessage}"${retry ? `\n\n(Answer as ${profile.shortName} now.)` : ''}`,
      config: {
        systemInstruction,
        // the retry varies the request: an identical one tends to fail identically
        thinkingConfig: { thinkingLevel: retry ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        abortSignal: signal,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            npcReply: { type: Type.STRING },
            animationState: { type: Type.STRING },
            emotion: { type: Type.STRING, enum: VALID_EMOTIONS },
            innerThought: { type: Type.STRING },
            decisionRationale: { type: Type.STRING },
            requestRefused: { type: Type.BOOLEAN },
            trustDelta: { type: Type.INTEGER },
            suspicionDelta: { type: Type.INTEGER },
            stressDelta: { type: Type.INTEGER },
            heatDelta: { type: Type.INTEGER },
            newMood: { type: Type.STRING },
            beliefUpdates: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  status: { type: Type.STRING, enum: VALID_BELIEF_STATUS },
                },
                required: ['text', 'status'],
              },
            },
            contradictionNoted: { type: Type.STRING },
            unresolvedQuestion: { type: Type.STRING },
            propEffect: { type: Type.STRING },
            distractedBy: { type: Type.STRING },
            moveTargetNpcToRoom: { type: Type.STRING },
            leftBuilding: { type: Type.BOOLEAN },
            gossipTargetNpcId: { type: Type.STRING },
            gossipText: { type: Type.STRING },
            relationshipTargetNpcId: { type: Type.STRING },
            relationshipDelta: { type: Type.INTEGER },
            discoveredClue: { type: Type.STRING },
            worldFlagsToAdd: { type: Type.ARRAY, items: { type: Type.STRING } },
            cameraDisabledInRoom: { type: Type.STRING },
            unlockRoomId: { type: Type.STRING },
            eventHeadline: { type: Type.STRING },
            sceneTitle: { type: Type.STRING },
            scenePrompt: { type: Type.STRING },
            endingTriggered: { type: Type.STRING },
          },
          required: [
            'npcReply',
            'animationState',
            'emotion',
            'innerThought',
            'decisionRationale',
            'requestRefused',
            'trustDelta',
            'suspicionDelta',
            'stressDelta',
            'heatDelta',
            'newMood',
            'eventHeadline',
          ],
          // npcReply first so speech synthesis can start before the rest is generated
          propertyOrdering: [
            'npcReply',
            'animationState',
            'emotion',
            'innerThought',
            'decisionRationale',
            'requestRefused',
            'trustDelta',
            'suspicionDelta',
            'stressDelta',
            'heatDelta',
            'newMood',
            'beliefUpdates',
            'contradictionNoted',
            'unresolvedQuestion',
            'propEffect',
            'distractedBy',
            'moveTargetNpcToRoom',
            'leftBuilding',
            'gossipTargetNpcId',
            'gossipText',
            'relationshipTargetNpcId',
            'relationshipDelta',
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
    let text = '';
    let finishInfo = '';
    for await (const chunk of stream) {
      text += chunk.text ?? '';
      const reason = chunk.candidates?.[0]?.finishReason ?? chunk.promptFeedback?.blockReason;
      if (reason) finishInfo = String(reason);
      if (!replyEmitted && onReply) {
        const reply = extractStreamedReply(text);
        if (reply !== null) {
          replyEmitted = true;
          onReply(reply);
        }
      }
    }
    return { text: text.trim(), finishInfo };
  };

  let replyEmitted = false;
  let attempt = await runOnce(false);
  if (!attempt.text && !replyEmitted && !signal?.aborted) {
    console.warn(`[engine] ${CHARACTER_MODEL} returned nothing for ${targetNpcId} (${attempt.finishInfo || 'no reason'}), retrying once`);
    attempt = await runOnce(true);
  }
  const rawText = attempt.text;
  if (!rawText) {
    throw new Error(
      `${CHARACTER_MODEL} returned an empty response${attempt.finishInfo ? ` (${attempt.finishInfo})` : ''}.`
    );
  }

  const parsed = JSON.parse(rawText);
  if (!replyEmitted && onReply && parsed.npcReply) onReply(String(parsed.npcReply));

  const room = (v: unknown) => (VALID_ROOMS.includes(v as RoomId) ? (v as RoomId) : null);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  // Reasoning shows up in state, not just words: harder characters warm up
  // slowly and alarm quickly (difficulty-derived multipliers).
  const rawTrust = Number(parsed.trustDelta) || 0;
  const rawSuspicion = Number(parsed.suspicionDelta) || 0;
  const trustDelta = Math.round(rawTrust > 0 ? rawTrust * profile.tuning.trustGain : rawTrust);
  const suspicionDelta = Math.round(rawSuspicion > 0 ? rawSuspicion * profile.tuning.suspicionGain : rawSuspicion);

  const gossipTarget = isNpcId(parsed.gossipTargetNpcId) && parsed.gossipTargetNpcId !== targetNpcId ? parsed.gossipTargetNpcId : null;
  const relTarget =
    isNpcId(parsed.relationshipTargetNpcId) && parsed.relationshipTargetNpcId !== targetNpcId
      ? parsed.relationshipTargetNpcId
      : null;
  const beliefUpdates = Array.isArray(parsed.beliefUpdates)
    ? parsed.beliefUpdates
        .filter((b: { text?: unknown }) => typeof b?.text === 'string' && b.text.trim())
        .slice(0, 4)
        .map((b: { text: string; status?: unknown }) => ({
          text: b.text.trim(),
          status: VALID_BELIEF_STATUS.includes(b.status as BeliefStatus) ? (b.status as BeliefStatus) : 'belief',
        }))
    : [];
  const ending = VALID_ENDINGS.includes(parsed.endingTriggered) ? parsed.endingTriggered : null;

  return {
    npcReply: String(parsed.npcReply || '...'),
    innerThought: String(parsed.innerThought || ''),
    trustDelta: clamp(trustDelta, -35, 35),
    suspicionDelta: clamp(suspicionDelta, -30, 45),
    heatDelta: clamp(Number(parsed.heatDelta) || 0, -20, 40),
    newMood: String(parsed.newMood || targetNpc.mood),
    emotion: VALID_EMOTIONS.includes(parsed.emotion) ? (parsed.emotion as EmotionalState) : targetNpc.emotion,
    stressDelta: clamp(Number(parsed.stressDelta) || 0, -20, 25),
    beliefUpdates,
    contradictionNoted: str(parsed.contradictionNoted),
    unresolvedQuestion: str(parsed.unresolvedQuestion),
    decisionRationale: String(parsed.decisionRationale || ''),
    requestRefused: Boolean(parsed.requestRefused),
    relationshipChange:
      relTarget && Number(parsed.relationshipDelta)
        ? { npcId: relTarget, delta: clamp(Number(parsed.relationshipDelta), -30, 30) }
        : null,
    // personal characters are off-site; only bank staff can walk out
    leftBuilding: Boolean(parsed.leftBuilding) && targetNpc.currentRoomId !== null,
    animationState: VALID_ANIMATIONS.includes(parsed.animationState)
      ? (parsed.animationState as NpcAnimationState)
      : 'talking',
    propEffect: VALID_EFFECTS.includes(parsed.propEffect) ? (parsed.propEffect as PropEffect) : null,
    distractedBy: str(parsed.distractedBy),
    // off-site characters cannot be moved into bank rooms
    moveTargetNpcToRoom: targetNpc.currentRoomId !== null ? room(parsed.moveTargetNpcToRoom) : null,
    gossipBroadcast:
      gossipTarget && str(parsed.gossipText)
        ? { targetNpcId: gossipTarget, gossipText: `${profile.shortName}: ${String(parsed.gossipText).trim()}` }
        : null,
    discoveredClue: str(parsed.discoveredClue),
    worldFlagsToAdd: Array.isArray(parsed.worldFlagsToAdd) ? parsed.worldFlagsToAdd.map(String) : [],
    cameraDisabledInRoom: room(parsed.cameraDisabledInRoom),
    unlockRoomId: room(parsed.unlockRoomId),
    eventHeadline: String(parsed.eventHeadline || `${profile.shortName} reacted.`),
    sceneTitle: str(parsed.sceneTitle),
    scenePrompt: str(parsed.scenePrompt),
    endingTriggered: ending,
  };
}
