/**
 * F13 Espresso client (OpenAI Chat Completions shape, one SVG per request).
 * See f13-espresso-api.pdf: POST {base}/chat/completions, model "espresso",
 * Bearer auth, no streaming, up to 300 s per request, max 2 requests/second
 * per account, keys expire after 48 hours.
 */

import { recordEvent } from '../events/eventStore.js';

const DEFAULT_BASE_URL = 'https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1';
const REQUEST_TIMEOUT_MS = 300_000;
/** at most 2 request starts per second (account-wide), so space them out */
const MIN_START_GAP_MS = 550;
const MAX_CONCURRENT = 2;

export type F13ErrorCode =
  | 'not_configured'
  | 'key_expired'
  | 'unsupported_request'
  | 'rate_limited'
  | 'generation_failed'
  | 'timeout'
  | 'bad_request'
  | 'network';

export class F13Error extends Error {
  constructor(
    public readonly code: F13ErrorCode,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = 'F13Error';
  }
}

export interface F13Result {
  svg: string;
  ms: number;
}

function baseUrl(): string {
  return (process.env.F13_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function isF13Configured(): boolean {
  return Boolean(process.env.F13_API_KEY);
}

/** F13 promises script-free SVG; strip anything active anyway before it is stored or served. */
export function sanitizeSvg(raw: string): string {
  const match = raw.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) return '';
  return match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son\w+\s*=\s*'[^']*'/gi, '')
    .replace(/(href\s*=\s*["'])\s*javascript:[^"']*/gi, '$1#');
}

// ----------------------------------------------------------- request queue
let active = 0;
let lastStart = 0;
const waiters: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  while (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  active += 1;
  const wait = lastStart + MIN_START_GAP_MS - Date.now();
  lastStart = Math.max(Date.now(), lastStart + MIN_START_GAP_MS);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

function releaseSlot() {
  active -= 1;
  waiters.shift()?.();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function requestOnce(prompt: string): Promise<string> {
  const apiKey = process.env.F13_API_KEY;
  if (!apiKey) throw new F13Error('not_configured', 'F13_API_KEY is not configured on the server.');

  let response: Response;
  try {
    response = await fetch(`${baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'espresso', messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new F13Error('timeout', 'F13 took longer than 300 s.');
    }
    throw new F13Error('network', `F13 unreachable: ${err instanceof Error ? err.message : String(err)}`);
  }

  const body = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { code?: string; message?: string };
  };

  if (!response.ok) {
    const msg = body.error?.message || `HTTP ${response.status}`;
    switch (response.status) {
      case 401:
        throw new F13Error('key_expired', 'F13 key is invalid or past its 48 hours. Get a new key and update F13_API_KEY.', 401);
      case 422:
        throw new F13Error('unsupported_request', msg, 422);
      case 429: {
        const retryAfter = Number(response.headers.get('retry-after')) || 1;
        const err = new F13Error('rate_limited', msg, 429);
        (err as F13Error & { retryAfterS: number }).retryAfterS = retryAfter;
        throw err;
      }
      case 502:
        throw new F13Error('generation_failed', msg, 502);
      case 504:
        throw new F13Error('timeout', msg, 504);
      default:
        throw new F13Error('bad_request', `${response.status} ${body.error?.code ?? ''}: ${msg}`, response.status);
    }
  }

  const svg = sanitizeSvg(body.choices?.[0]?.message?.content ?? '');
  if (!svg) throw new F13Error('generation_failed', 'F13 returned no SVG.');
  return svg;
}

/**
 * Draw one picture. Queued so the whole server stays under F13's 2 req/s
 * account limit; 429 waits for Retry-After, 502/504 are retried once.
 */
export async function drawWithF13(prompt: string): Promise<F13Result> {
  const started = Date.now();
  try {
    const result = await drawWithRetries(prompt);
    recordEvent({
      type: 'f13.draw',
      source: 'art',
      durationMs: result.ms,
      payload: { prompt, svgChars: result.svg.length, svg: result.svg },
    });
    return result;
  } catch (err) {
    recordEvent({
      type: 'f13.draw',
      source: 'art',
      ok: false,
      durationMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
      payload: { prompt, code: err instanceof F13Error ? err.code : null },
    });
    throw err;
  }
}

async function drawWithRetries(prompt: string): Promise<F13Result> {
  const started = Date.now();
  let transientRetries = 0;
  let rateRetries = 0;
  for (;;) {
    await acquireSlot();
    let failure: unknown;
    try {
      const svg = await requestOnce(prompt);
      return { svg, ms: Date.now() - started };
    } catch (err) {
      failure = err;
    } finally {
      releaseSlot();
    }
    if (!(failure instanceof F13Error)) throw failure;
    if (failure.code === 'rate_limited' && rateRetries < 4) {
      rateRetries += 1;
      await sleep(((failure as F13Error & { retryAfterS?: number }).retryAfterS ?? 1) * 1000);
      continue;
    }
    if ((failure.code === 'generation_failed' || failure.code === 'timeout') && transientRetries < 1) {
      transientRetries += 1;
      continue;
    }
    throw failure;
  }
}
