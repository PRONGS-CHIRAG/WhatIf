/**
 * Build the VaultBreach world art with F13.
 *
 *   npm run world:build                     # generate only missing assets
 *   npm run world:build -- --force          # regenerate every image (keeps the bible)
 *   npm run world:build -- --fresh-bible    # master art director redesigns the world first
 *   npm run world:build -- --only=npc-barney,room-vault
 *   npm run world:build -- --note="npc-aura=came out faceless; make it read as a friendly robot"
 *     (art-direction note: master rewrites the prompt, reviewer checks it, F13 redraws)
 *
 * Output: public/world/{bible.json, manifest.json, <asset>.svg}
 * manifest.json records, per asset, the master's prompt and every reviewer verdict.
 */
import 'dotenv/config';
import { ensureWorld, worldAssetSpecs } from '../server/art/worldBuilder.js';
import { closeEventStore, initEventStore } from '../server/events/eventStore.js';

const args = process.argv.slice(2);
const only = args
  .find((a) => a.startsWith('--only='))
  ?.slice('--only='.length)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const notes: Record<string, string> = {};
for (const a of args.filter((x) => x.startsWith('--note='))) {
  const body = a.slice('--note='.length);
  const eq = body.indexOf('=');
  if (eq > 0) notes[body.slice(0, eq).trim()] = body.slice(eq + 1).trim();
}

if (args.includes('--list')) {
  for (const spec of worldAssetSpecs()) console.log(`${spec.id.padEnd(34)} ${spec.label}`);
  process.exit(0);
}

for (const key of ['F13_API_KEY', 'GEMINI_API_KEY']) {
  if (!process.env[key]) {
    console.error(`${key} is not set (see .env).`);
    process.exit(1);
  }
}

await initEventStore();
const started = Date.now();
ensureWorld({
  force: args.includes('--force'),
  freshBible: args.includes('--fresh-bible'),
  only,
  notes,
  log: (line) => console.log(line),
})
  .then(async (manifest) => {
    const total = worldAssetSpecs().length;
    const have = Object.keys(manifest.assets).length;
    console.log(`done in ${Math.round((Date.now() - started) / 1000)}s — ${have}/${total} assets in public/world`);
    await closeEventStore();
    process.exit(have >= total ? 0 : 1);
  })
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await closeEventStore();
    process.exit(1);
  });
