import { GenerateContentParameters, GenerateContentResponse, GoogleGenAI } from '@google/genai';
import { recordEvent } from './events/eventStore.js';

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
    instrumentGemini(cachedClient);
  }
  return cachedClient;
}

function safeText(response: GenerateContentResponse): string {
  try {
    return response.text ?? '';
  } catch {
    return '';
  }
}

/** Aborts are normal (speculative replies, superseded overseer checks), not failures. */
function wasAborted(params: GenerateContentParameters, err: unknown): boolean {
  return Boolean(params.config?.abortSignal?.aborted) || (err instanceof Error && err.name === 'AbortError');
}

function llmRequest(params: GenerateContentParameters) {
  const { abortSignal: _signal, ...config } = (params.config ?? {}) as Record<string, unknown>;
  return { contents: params.contents, config };
}

/** Record every Gemini call (prompt, response, latency, outcome) in the ClickHouse event store. */
function instrumentGemini(client: GoogleGenAI) {
  const models = client.models;
  const generate = models.generateContent;
  models.generateContent = async (params) => {
    const started = Date.now();
    try {
      const response = await generate(params);
      recordEvent({
        type: 'llm.generate',
        source: 'llm',
        model: params.model,
        durationMs: Date.now() - started,
        payload: { request: llmRequest(params), response: safeText(response), usage: response.usageMetadata },
      });
      return response;
    } catch (err) {
      const cancelled = wasAborted(params, err);
      recordEvent({
        type: 'llm.generate',
        source: 'llm',
        model: params.model,
        ok: cancelled,
        durationMs: Date.now() - started,
        error: cancelled ? null : err instanceof Error ? err.message : String(err),
        payload: { request: llmRequest(params), status: cancelled ? 'cancelled' : 'failed' },
      });
      throw err;
    }
  };

  const generateStream = models.generateContentStream;
  models.generateContentStream = async (params) => {
    const started = Date.now();
    let stream: AsyncGenerator<GenerateContentResponse>;
    try {
      stream = await generateStream(params);
    } catch (err) {
      const cancelled = wasAborted(params, err);
      recordEvent({
        type: 'llm.stream',
        source: 'llm',
        model: params.model,
        ok: cancelled,
        durationMs: Date.now() - started,
        error: cancelled ? null : err instanceof Error ? err.message : String(err),
        payload: { request: llmRequest(params), status: cancelled ? 'cancelled' : 'failed' },
      });
      throw err;
    }
    return (async function* () {
      let text = '';
      let firstChunkMs: number | null = null;
      let usage: unknown;
      let status: 'completed' | 'cancelled' | 'failed' = 'cancelled';
      let error: string | null = null;
      try {
        for await (const chunk of stream) {
          if (firstChunkMs === null) firstChunkMs = Date.now() - started;
          text += safeText(chunk);
          if (chunk.usageMetadata) usage = chunk.usageMetadata;
          yield chunk;
        }
        status = 'completed';
      } catch (err) {
        if (wasAborted(params, err)) {
          status = 'cancelled';
        } else {
          status = 'failed';
          error = err instanceof Error ? err.message : String(err);
        }
        throw err;
      } finally {
        // 'cancelled' = consumer stopped early (e.g. an aborted speculative reply)
        recordEvent({
          type: 'llm.stream',
          source: 'llm',
          model: params.model,
          ok: status !== 'failed',
          durationMs: Date.now() - started,
          error,
          payload: { request: llmRequest(params), response: text, status, firstChunkMs, usage },
        });
      }
    })();
  };
}
