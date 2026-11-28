// Launches the ClickHouse MCP server (mcp-clickhouse via uvx) with the
// CLICKHOUSE_* credentials from this project's .env, so they live in one place.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

if (!process.env.CLICKHOUSE_HOST) {
  console.error('[mcp-clickhouse] CLICKHOUSE_HOST is empty — fill in the ClickHouse section of .env');
}

const child = spawn('uvx', ['mcp-clickhouse'], { stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error(`[mcp-clickhouse] could not start uvx: ${err.message}`);
  process.exit(1);
});
