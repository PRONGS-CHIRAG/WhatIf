import 'dotenv/config';
import { createClient } from '@clickhouse/client';
import { clickhouseUrl, quoteDb, closeEventStore, eventStoreSchema, flushEvents, initEventStore, recordEvent } from '../server/events/eventStore.js';

/**
 *   npm run events:schema   print the DDL (paste into the ClickHouse console / MCP)
 *   npm run events:check    create the tables, write one probe event, read it back
 */
const command = process.argv[2] ?? 'check';
const db = process.env.CLICKHOUSE_DATABASE || 'vaultbreach';

if (command === 'schema') {
  console.log(eventStoreSchema(db).map((s) => `${s};`).join('\n\n'));
  process.exit(0);
}

if (command !== 'check') {
  console.error(`unknown command "${command}" (use: schema | check)`);
  process.exit(1);
}

if (!(await initEventStore())) {
  console.error('Event store is not available — set CLICKHOUSE_URL or CLICKHOUSE_HOST (and CLICKHOUSE_USER / CLICKHOUSE_PASSWORD).');
  process.exit(1);
}

const probe = `probe-${Date.now()}`;
recordEvent({ type: 'store.check', source: 'server', sessionId: probe, payload: { hello: 'clickhouse' } });
await flushEvents();
await closeEventStore();

const reader = createClient({
  url: clickhouseUrl() ?? undefined,
  username: process.env.CLICKHOUSE_USER || 'default',
  password: process.env.CLICKHOUSE_PASSWORD || '',
});
const rows = await (
  await reader.query({
    query: `SELECT event_type, session_id, payload FROM ${quoteDb(db)}.events WHERE session_id = {probe:String}`,
    query_params: { probe },
    format: 'JSONEachRow',
  })
).json();
const counts = await (
  await reader.query({
    query: `SELECT event_type, count() AS n FROM ${quoteDb(db)}.events GROUP BY event_type ORDER BY n DESC LIMIT 20`,
    format: 'JSONEachRow',
  })
).json();
await reader.close();

console.log(rows.length === 1 ? `OK: probe event round-tripped through ${db}.events` : `FAIL: probe not found`, rows);
console.table(counts);
process.exit(rows.length === 1 ? 0 : 1);
