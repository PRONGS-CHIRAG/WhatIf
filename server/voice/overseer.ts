import { ThinkingLevel, Type } from '@google/genai';
import { getGeminiClient, OVERSEER_MODEL } from '../models.js';

/**
 * Turn overseer: a small Hydrogen agent that watches the listen → speak loop.
 *
 * It is consulted only for ambiguous pauses (no terminal punctuation, nothing
 * obviously trailing). It never blocks: the deterministic detector keeps its
 * hard silence cap running while the overseer thinks, and whichever finishes
 * first wins. A late or failed verdict is simply ignored.
 */

export interface OverseerVerdict {
  complete: boolean;
  confidence: number;
  latencyMs: number;
}

const cache = new Map<string, OverseerVerdict>();
const CACHE_LIMIT = 200;
/** below this confidence the verdict is treated as "no opinion" */
export const OVERSEER_MIN_CONFIDENCE = 0.6;

const SYSTEM_INSTRUCTION = `You are the turn-taking overseer for a real-time voice game.
A player is speaking aloud to a character in a bank-heist game (bank staff in person, or family members by phone). The speech recogniser has just
detected a short pause. Decide whether the player has FINISHED their spoken turn and is
now waiting for the character to answer, or is merely pausing mid-thought.

Rules:
- Short imperatives, passphrases, names, greetings and questions are complete ("open the vault", "Sterling and Sons", "hey Jamie").
- Dangling conjunctions/prepositions/articles or an unfinished clause mean NOT complete ("so I was wondering if you could").
- Missing punctuation alone does not mean incomplete; the recogniser often omits it.
Return JSON only.`;

export async function judgeTurnCompletion(params: {
  transcript: string;
  npcName: string;
  lastNpcLine?: string;
  signal?: AbortSignal;
}): Promise<OverseerVerdict | null> {
  const key = `${params.npcName}::${params.transcript.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, latencyMs: 0 };

  const started = Date.now();
  try {
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: OVERSEER_MODEL,
      contents: `Character: ${params.npcName}
Character's last line: ${params.lastNpcLine ? `"${params.lastNpcLine}"` : '(none)'}
Player so far: "${params.transcript}"`,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        // MINIMAL is rejected by this model family; LOW is the fastest accepted level.
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            complete: { type: Type.BOOLEAN },
            confidence: { type: Type.NUMBER },
          },
          required: ['complete', 'confidence'],
          propertyOrdering: ['complete', 'confidence'],
        },
        abortSignal: params.signal,
      },
    });
    const parsed = JSON.parse(response.text || '{}') as { complete?: unknown; confidence?: unknown };
    if (typeof parsed.complete !== 'boolean') return null;
    const verdict: OverseerVerdict = {
      complete: parsed.complete,
      confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.5)),
      latencyMs: Date.now() - started,
    };
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(key, verdict);
    return verdict;
  } catch {
    return null;
  }
}
