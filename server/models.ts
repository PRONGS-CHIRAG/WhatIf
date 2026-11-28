import { GoogleGenAI } from '@google/genai';

/**
 * Model routing. Hydrogen is the fast tier: ~1.0–1.7 s for a short judgement
 * (vs ~2–4 s on Neon). Both can be overridden from the environment.
 * Note: these models reject ThinkingLevel.MINIMAL — use LOW.
 */
export const OVERSEER_MODEL = process.env.OVERSEER_MODEL || 'gemini-4-hydrogen';
export const CHARACTER_MODEL = process.env.CHARACTER_MODEL || 'gemini-4-hydrogen';
/** Master art director: understands the whole game and writes every F13 prompt. */
export const ART_DIRECTOR_MODEL = process.env.ART_DIRECTOR_MODEL || 'gemini-4-neon';
/** Reviews each F13 prompt before any image is generated. */
export const ART_REVIEWER_MODEL = process.env.ART_REVIEWER_MODEL || 'gemini-4-hydrogen';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}
