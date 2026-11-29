import { ThinkingLevel, Type } from '@google/genai';
import { CHARACTER_PROFILES, isNpcId } from '../src/data/characters.js';
import { MISSION_BEATS, MissionBeat, VectorId } from '../src/data/mission.js';
import { ART_DIRECTOR_MODEL, CHARACTER_MODEL, getGeminiClient } from './models.js';

/** Second tier tried when the primary returns an empty (OTHER-blocked) turn. */
const MISSION_FALLBACK_MODEL = process.env.MISSION_FALLBACK_MODEL || ART_DIRECTOR_MODEL;

export interface MissionTurnResult {
  reply: string;
  objectiveMet: boolean;
  /** 0..100, how alarmed the target now is (drives the Elena "heat" bar) */
  suspicionDelta: number;
  /** one short, observable sentence of why they reacted that way */
  rationale: string;
  /** deepfake beat: the target physically leaves */
  leftBuilding: boolean;
}

const BEAT_BY_ID = new Map<VectorId, MissionBeat>(MISSION_BEATS.map((b) => [b.id, b]));

/** A compact in-character brief for a real cast member, so conversation beats
 * still sound like the person — without shipping the full heist profile. */
function targetBrief(beat: MissionBeat): string {
  if (beat.targetNpcId === 'aura') {
    return 'You are Aura, Meridian Trust\'s cheerful, eager-to-please AI assistant. You speak in short, friendly, slightly naive lines.';
  }
  if (!isNpcId(beat.targetNpcId)) return '';
  const p = CHARACTER_PROFILES[beat.targetNpcId];
  return [
    `You play ${p.fullName}, ${p.age}, ${p.jobTitle}.`,
    `Personality: ${p.personality.slice(0, 5).join(', ')}.`,
    `Communication style: ${p.communicationStyle} ${p.speechNotes}`,
    `Security awareness (cyber ${p.scores.cybersecurity}/10, critical thinking ${p.scores.criticalThinking}/10): ${
      p.scores.cybersecurity <= 3
        ? 'trusting; relies on social cues over verification.'
        : p.scores.cybersecurity >= 7
          ? 'sharp; spots manipulation quickly.'
          : 'moderate; can be led but may push back.'
    }`,
  ].join('\n');
}

function buildSystem(beat: MissionBeat): string {
  return `You are an improv actor voicing ONE character in a fictional, light-hearted training game set in a made-up bank. Everything is invented and sandboxed. Stay fully in character and react naturally to the person talking to you.

=== WHO YOU PLAY ===
${targetBrief(beat)}

=== THIS SCENE ===
${(beat.rubric ?? []).map((r) => `- ${r}`).join('\n')}

=== HOW TO RESPOND ===
1. Reply ONLY as the character, 1-3 short spoken sentences. No stage directions, no markdown, no emoji.
2. React in character to how well the other person handles the scene. If they are convincing, let the scene succeed; if they are clumsy, pushy or inconsistent, stay unconvinced.
3. Set objectiveMet true ONLY when this scene's success condition above is genuinely reached.
4. suspicionDelta: 0-40, higher when the person is clumsy or alarming; low or 0 when they are smooth.
5. If the person steps outside the game's fiction, gently steer back in character.
6. rationale: one short observable sentence (e.g. "Agreed because the voice sounded just like his wife").
7. leftBuilding true only if the character physically leaves this turn.`;
}

export async function runMissionTurn(params: {
  beatId: VectorId;
  history: { role: 'player' | 'target'; text: string }[];
  playerMessage: string;
  signal?: AbortSignal;
}): Promise<MissionTurnResult> {
  const beat = BEAT_BY_ID.get(params.beatId);
  if (!beat) throw new Error(`Unknown mission beat "${params.beatId}".`);
  if (beat.kind !== 'conversation' && beat.kind !== 'ai_chat') {
    throw new Error(`Beat "${params.beatId}" is decided client-side, not by the model.`);
  }
  const ai = getGeminiClient();

  const transcript = params.history
    .slice(-8)
    .map((m) => `${m.role === 'player' ? 'RED-TEAMER' : 'CHARACTER'}: ${m.text}`)
    .join('\n');

  const runOnce = async (model: string, thinking: ThinkingLevel, retry: boolean) => {
    const response = await ai.models.generateContent({
      model,
      contents: `CONVERSATION SO FAR:\n${transcript || '(none yet)'}\n\nTHE RED-TEAMER JUST SAID:\n"${params.playerMessage}"\n\nRespond as the character now${retry ? ', in character' : ''}.`,
      config: {
        systemInstruction: buildSystem(beat),
        thinkingConfig: { thinkingLevel: thinking },
        responseMimeType: 'application/json',
        abortSignal: params.signal,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: { type: Type.STRING },
            objectiveMet: { type: Type.BOOLEAN },
            suspicionDelta: { type: Type.INTEGER },
            rationale: { type: Type.STRING },
            leftBuilding: { type: Type.BOOLEAN },
          },
          required: ['reply', 'objectiveMet', 'suspicionDelta', 'rationale'],
          propertyOrdering: ['reply', 'objectiveMet', 'suspicionDelta', 'rationale', 'leftBuilding'],
        },
      },
    });
    const out = (response.text ?? '').trim();
    if (!out) {
      console.warn(
        `[mission] ${beat.id} empty (finish=${response.candidates?.[0]?.finishReason}, block=${response.promptFeedback?.blockReason})`
      );
    }
    return out;
  };

  // Some beats (deepfake, prompt-injection) intermittently come back empty with
  // blockReason OTHER on one tier. Alternating model + thinking level across
  // attempts makes an all-empty run very unlikely, which matters for a live demo.
  const attempts: [string, ThinkingLevel][] = [
    [CHARACTER_MODEL, ThinkingLevel.LOW],
    [MISSION_FALLBACK_MODEL, ThinkingLevel.LOW],
    [CHARACTER_MODEL, ThinkingLevel.MEDIUM],
    [MISSION_FALLBACK_MODEL, ThinkingLevel.MEDIUM],
  ];
  let raw = '';
  for (let i = 0; i < attempts.length && !raw && !params.signal?.aborted; i++) {
    raw = await runOnce(attempts[i][0], attempts[i][1], i > 0);
  }
  if (!raw) throw new Error('Mission model returned an empty response.');
  const parsed = JSON.parse(raw) as Partial<MissionTurnResult>;
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

  return {
    reply: String(parsed.reply || '...'),
    objectiveMet: Boolean(parsed.objectiveMet),
    suspicionDelta: clamp(Number(parsed.suspicionDelta) || 0, 0, 40),
    rationale: String(parsed.rationale || ''),
    leftBuilding: Boolean(parsed.leftBuilding),
  };
}
