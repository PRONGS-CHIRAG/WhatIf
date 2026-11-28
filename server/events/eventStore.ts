import { randomUUID } from 'crypto';
import os from 'os';
import { ClickHouseClient, createClient } from '@clickhouse/client';

/**
 * ClickHouse event store.
 *
 * Every server-side event (voice WebSocket traffic, HTTP API calls, Gemini
 * calls, F13 draws, server lifecycle) is appended to `<db>.events`; each
 * finished voice turn also gets one typed row in `<db>.voice_turns`.
 *
 * Writes never block gameplay: recordEvent() only pushes onto an in-memory
 * buffer, which is flushed in batches (every FLUSH_INTERVAL_MS or once
 * FLUSH_MAX_ROWS are waiting). With CLICKHOUSE_URL unset — or EVENT_STORE=0 —
 * every call is a no-op.
 *
 * Env: CLICKHOUSE_URL (e.g. https://abc.eu-central-1.aws.clickhouse.cloud:8443
 * or http://localhost:8123) — or CLICKHOUSE_HOST/PORT/SECURE as used by
 * mcp-clickhouse — plus CLICKHOUSE_USER (default "default"),
 * CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE (default "vaultbreach").
 */

export type EventSource = 'voice_ws' | 'http' | 'llm' | 'art' | 'server';
export type EventDirection = 'in' | 'out' | 'internal';

export interface EventInput {
  type: string;
  source: EventSource;
  direction?: EventDirection;
  sessionId?: string;
  turnId?: number;
  npcId?: string | null;
  ok?: boolean;
  durationMs?: number | null;
  model?: string | null;
  error?: string | null;
  payload?: unknown;
}

export interface VoiceTurnInput {
  sessionId: string;
  turnId: number;
  npcId: string;
  model: string;
  overseerModel: string;
  overseerCalls: number;
  speculativeHeadStartMs: number;
  commitToReplyTextMs: number | null;
  commitToFirstAudioMs: number | null;
  pauseToCommitMs: number | null;
  transcript: string;
  replyText: string;
  voiceFailed: boolean;
  muted: boolean;
  micBytes: number;
}

const FLUSH_INTERVAL_MS = 1000;
const FLUSH_MAX_ROWS = 500;
/** Rows kept in memory while ClickHouse is unreachable; oldest are dropped beyond this. */
const MAX_BUFFERED_ROWS = 20_000;
/** Strings longer than this inside a payload (base64 audio, SVGs) are replaced by a marker. */
const MAX_STRING_CHARS = 16_000;
const MAX_PAYLOAD_CHARS = 256_000;

/** Letters, digits, `_` and `-` (e.g. bbh-analytics-dev); always used backtick-quoted. */
const DB_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/** Backtick-quote a validated database name so names with `-` work. */
export function quoteDb(db: string): string {
  return `\`${db}\``;
}
const INSTANCE = `${os.hostname()}:${process.pid}`;

export function eventStoreSchema(dbName: string): string[] {
  const db = quoteDb(dbName);
  return [
    `CREATE DATABASE IF NOT EXISTS ${db}`,
    `CREATE TABLE IF NOT EXISTS ${db}.events
(
    event_id    UUID,
    ts          DateTime64(3, 'UTC'),
    event_type  LowCardinality(String),
    source      LowCardinality(String),
    direction   LowCardinality(String),
    session_id  String,
    turn_id     UInt32,
    npc_id      LowCardinality(String),
    ok          Bool,
    duration_ms UInt32,
    model       LowCardinality(String),
    error       String,
    payload     String CODEC(ZSTD(3)),
    instance    LowCardinality(String),
    INDEX idx_session session_id TYPE bloom_filter GRANULARITY 4
)
ENGINE = MergeTree
ORDER BY (event_type, ts)`,
    `CREATE TABLE IF NOT EXISTS ${db}.voice_turns
(
    ts                        DateTime64(3, 'UTC'),
    session_id                String,
    turn_id                   UInt32,
    npc_id                    LowCardinality(String),
    model                     LowCardinality(String),
    overseer_model            LowCardinality(String),
    overseer_calls            UInt16,
    speculative_head_start_ms UInt32,
    commit_to_reply_text_ms   Nullable(UInt32),
    commit_to_first_audio_ms  Nullable(UInt32),
    pause_to_commit_ms        Nullable(UInt32),
    transcript                String,
    reply_text                String,
    voice_failed              Bool,
    muted                     Bool,
    mic_bytes                 UInt32,
    instance                  LowCardinality(String)
)
ENGINE = MergeTree
ORDER BY (npc_id, ts)`,
  ];
}

// ------------------------------------------------------------------ state

type Row = Record<string, unknown>;

let client: ClickHouseClient | null = null;
let database = 'vaultbreach';
let enabled = false;
let ready = false;
let initPromise: Promise<boolean> | null = null;
let flushTimer: NodeJS.Timeout | null = null;
let flushing: Promise<void> | null = null;
let eventRows: Row[] = [];
let turnRows: Row[] = [];
let dropped = 0;
let lastWarnAt = 0;

function warn(message: string) {
  const now = Date.now();
  if (now - lastWarnAt < 30_000) return;
  lastWarnAt = now;
  console.warn(`[events] ${message}`);
}

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message || (err as NodeJS.ErrnoException).code || err.name;
  return String(err);
}

function nowTs(): string {
  // DateTime64(3,'UTC') accepts "YYYY-MM-DD hh:mm:ss.sss"
  return new Date().toISOString().replace('T', ' ').replace('Z', '');
}

function u32(n: number | null | undefined): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.round(n), 0xffffffff);
}

function nullableU32(n: number | null | undefined): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? u32(n) : null;
}

/** JSON-encode a payload, replacing binary blobs and very long strings so rows stay small. */
export function serializePayload(payload: unknown): string {
  if (payload === undefined) return '';
  try {
    const json = JSON.stringify(payload, (_key, value) => {
      if (typeof value === 'string' && value.length > MAX_STRING_CHARS) {
        return `[omitted ${value.length} chars]`;
      }
      if (value && typeof value === 'object' && value.type === 'Buffer' && Array.isArray(value.data)) {
        return `[binary ${value.data.length} bytes]`;
      }
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        return `[binary ${(value as ArrayBuffer).byteLength} bytes]`;
      }
      if (typeof value === 'bigint') return value.toString();
      return value;
    });
    if (json === undefined) return '';
    return json.length > MAX_PAYLOAD_CHARS ? `${json.slice(0, MAX_PAYLOAD_CHARS)}…[truncated ${json.length} chars]` : json;
  } catch {
    return '"[unserializable]"';
  }
}

function push(buffer: Row[], row: Row) {
  buffer.push(row);
  const total = eventRows.length + turnRows.length;
  if (total > MAX_BUFFERED_ROWS) {
    (eventRows.length >= turnRows.length ? eventRows : turnRows).shift();
    dropped += 1;
  }
  if (ready && eventRows.length + turnRows.length >= FLUSH_MAX_ROWS) void flushEvents();
}

// ------------------------------------------------------------------ public API

export function isEventStoreEnabled(): boolean {
  return enabled;
}

/** Fire-and-forget: append one event. Never throws, never awaits I/O. */
export function recordEvent(e: EventInput): void {
  if (!enabled) return;
  push(eventRows, {
    event_id: randomUUID(),
    ts: nowTs(),
    event_type: e.type,
    source: e.source,
    direction: e.direction ?? 'internal',
    session_id: e.sessionId ?? '',
    turn_id: u32(e.turnId),
    npc_id: e.npcId ?? '',
    ok: e.ok ?? true,
    duration_ms: u32(e.durationMs),
    model: e.model ?? '',
    error: e.error ? String(e.error).slice(0, 4000) : '',
    payload: serializePayload(e.payload),
    instance: INSTANCE,
  });
}

/** Fire-and-forget: one typed row per finished voice turn (latency analytics). */
export function recordVoiceTurn(t: VoiceTurnInput): void {
  if (!enabled) return;
  push(turnRows, {
    ts: nowTs(),
    session_id: t.sessionId,
    turn_id: u32(t.turnId),
    npc_id: t.npcId,
    model: t.model,
    overseer_model: t.overseerModel,
    overseer_calls: Math.min(u32(t.overseerCalls), 0xffff),
    speculative_head_start_ms: u32(t.speculativeHeadStartMs),
    commit_to_reply_text_ms: nullableU32(t.commitToReplyTextMs),
    commit_to_first_audio_ms: nullableU32(t.commitToFirstAudioMs),
    pause_to_commit_ms: nullableU32(t.pauseToCommitMs),
    transcript: t.transcript.slice(0, MAX_STRING_CHARS),
    reply_text: t.replyText.slice(0, MAX_STRING_CHARS),
    voice_failed: t.voiceFailed,
    muted: t.muted,
    mic_bytes: u32(t.micBytes),
    instance: INSTANCE,
  });
}

async function insertBatch(table: string, rows: Row[]): Promise<boolean> {
  if (!client || rows.length === 0) return true;
  try {
    await client.insert({ table: `${quoteDb(database)}.${table}`, values: rows, format: 'JSONEachRow' });
    return true;
  } catch (err) {
    warn(`insert into ${table} failed (${rows.length} rows kept for retry): ${errMsg(err)}`);
    return false;
  }
}

/** Write everything buffered so far. Safe to call concurrently; failed batches are re-queued. */
export function flushEvents(): Promise<void> {
  if (!ready || !client) return Promise.resolve();
  if (flushing) return flushing;
  if (eventRows.length === 0 && turnRows.length === 0) return Promise.resolve();
  const run = (async () => {
    // yield first so `flushing` is assigned before this body can finish
    await Promise.resolve();
    while (eventRows.length > 0 || turnRows.length > 0) {
      const events = eventRows.splice(0, 5000);
      const turns = turnRows.splice(0, 5000);
      const [eventsOk, turnsOk] = await Promise.all([insertBatch('events', events), insertBatch('voice_turns', turns)]);
      if (!eventsOk) eventRows = events.concat(eventRows).slice(-MAX_BUFFERED_ROWS);
      if (!turnsOk) turnRows = turns.concat(turnRows).slice(-MAX_BUFFERED_ROWS);
      if (!eventsOk || !turnsOk) break;
    }
    if (dropped > 0) {
      warn(`dropped ${dropped} events while ClickHouse was unreachable (buffer cap ${MAX_BUFFERED_ROWS})`);
      dropped = 0;
    }
  })();
  flushing = run.finally(() => {
    flushing = null;
  });
  return flushing;
}

/**
 * Connect, create the database/tables if missing, and start the flush loop.
 * Events recorded before this resolves are buffered and written once ready.
 * Resolves false (and stays a no-op) when not configured or unreachable.
 */
/**
 * CLICKHOUSE_URL, or the mcp-clickhouse style CLICKHOUSE_HOST / CLICKHOUSE_PORT /
 * CLICKHOUSE_SECURE, so one set of env vars configures both the app and the MCP server.
 */
export function clickhouseUrl(): string | null {
  const url = process.env.CLICKHOUSE_URL?.trim();
  if (url) return url;
  const host = process.env.CLICKHOUSE_HOST?.trim();
  if (!host) return null;
  const secure = (process.env.CLICKHOUSE_SECURE ?? 'true').toLowerCase() !== 'false';
  const port = process.env.CLICKHOUSE_PORT?.trim() || (secure ? '8443' : '8123');
  return `${secure ? 'https' : 'http'}://${host}:${port}`;
}

export function initEventStore(): Promise<boolean> {
  if (initPromise) return initPromise;
  const url = clickhouseUrl();
  if (!url || process.env.EVENT_STORE === '0') {
    console.log('[events] ClickHouse event store disabled (set CLICKHOUSE_URL or CLICKHOUSE_HOST to enable)');
    initPromise = Promise.resolve(false);
    return initPromise;
  }
  const db = (process.env.CLICKHOUSE_DATABASE || 'vaultbreach').trim();
  if (!DB_NAME_RE.test(db)) {
    console.warn(`[events] invalid CLICKHOUSE_DATABASE "${db}"; event store disabled`);
    initPromise = Promise.resolve(false);
    return initPromise;
  }
  database = db;
  enabled = true; // start buffering immediately so boot-time events are kept
  client = createClient({
    url,
    username: process.env.CLICKHOUSE_USER || 'default',
    password: process.env.CLICKHOUSE_PASSWORD || '',
    request_timeout: 15_000,
    compression: { request: true },
    application: 'vaultbreach-events',
  });

  initPromise = setupSchema(db).then((ok) => {
    if (ok) markReady(db);
    else scheduleSetupRetry(db, 0);
    return ok;
  });
  return initPromise;
}

/** Create the database (best effort: a restricted user may lack the grant) and the tables. */
async function setupSchema(db: string): Promise<boolean> {
  if (!client) return false;
  const [createDb, ...tables] = eventStoreSchema(db);
  try {
    await client.command({ query: createDb, clickhouse_settings: { wait_end_of_query: 1 } });
  } catch (err) {
    console.warn(`[events] could not create database ${db} (continuing, it may already exist): ${errMsg(err)}`);
  }
  try {
    for (const statement of tables) {
      await client.command({ query: statement, clickhouse_settings: { wait_end_of_query: 1 } });
    }
    return true;
  } catch (err) {
    console.warn(`[events] ClickHouse setup failed, buffering events and retrying: ${errMsg(err)}`);
    return false;
  }
}

const SETUP_RETRY_MS = [5_000, 15_000, 60_000];
let retryTimer: NodeJS.Timeout | null = null;

/** Keep buffering (up to the cap) and retry setup — e.g. a ClickHouse Cloud service waking from idle. */
function scheduleSetupRetry(db: string, attempt: number) {
  if (!enabled || !client) return;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    if (!enabled || !client) return;
    if (await setupSchema(db)) markReady(db);
    else scheduleSetupRetry(db, attempt + 1);
  }, SETUP_RETRY_MS[Math.min(attempt, SETUP_RETRY_MS.length - 1)]);
  retryTimer.unref();
}

function markReady(db: string) {
  ready = true;
  flushTimer = setInterval(() => void flushEvents(), FLUSH_INTERVAL_MS);
  flushTimer.unref();
  console.log(`[events] ClickHouse event store ready → ${db}.events, ${db}.voice_turns`);
  void flushEvents();
}

/** Flush what is buffered and close the connection (graceful shutdown). */
export async function closeEventStore(): Promise<void> {
  if (initPromise) await initPromise;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = null;
  await flushEvents();
  ready = false;
  enabled = false;
  await client?.close().catch(() => {});
  client = null;
}

let shutdownHooked = false;
/** Flush buffered events on SIGINT/SIGTERM before the process exits. */
export function flushEventsOnShutdown(): void {
  if (shutdownHooked) return;
  shutdownHooked = true;
  const handler = (signal: NodeJS.Signals) => {
    recordEvent({ type: 'server.stop', source: 'server', payload: { signal } });
    const timeout = setTimeout(() => process.exit(0), 5000);
    closeEventStore().finally(() => {
      clearTimeout(timeout);
      process.exit(0);
    });
  };
  process.once('SIGINT', handler);
  process.once('SIGTERM', handler);
}
