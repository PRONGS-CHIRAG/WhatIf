/**
 * Full room scenes + face-detailed characters.
 *
 *   npm run world:scenes                  # write prompts once (Neon), then draw anything not drawn yet
 *   npm run world:scenes -- --prompts-only   # only the one-time Neon call, no drawing
 *   npm run world:scenes -- --redraw         # redraw every image from the SAME frozen prompts
 *   npm run world:scenes -- --only=lobby,npc-alex
 *
 * Prompts are written ONCE by the scene director into public/world/scenes.json
 * and sent to F13 word for word: no reviewer, no rewrite, no redraft. Delete
 * scenes.json yourself if you ever want Neon to write a new set.
 *
 * Output: public/world/scene-<room>-<element>.svg, npc-<id>.svg (with face
 * features added), and scene-manifest.json listing what has been drawn.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { drawWithF13, F13Error } from '../server/art/f13Client.js';
import { addFaceFeatures } from '../server/art/faceFeatures.js';
import { getOrWriteScenes } from '../server/art/sceneDirector.js';
import { fitViewBox } from '../server/art/svgFit.js';
import { NPC_IDS, ROOM_IDS } from '../server/art/artDirector.js';

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',').map((s) => s.trim()).filter(Boolean);
const redraw = args.includes('--redraw');
const dir = path.resolve(process.cwd(), 'public/world');
const manifestFile = path.join(dir, 'scene-manifest.json');

interface SceneManifest {
  scenesVersion: number;
  drawn: Record<string, { file: string; prompt: string; f13Ms: number; generatedAt: string }>;
}

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is not set (see .env).');
  process.exit(1);
}

const scenes = await getOrWriteScenes((l) => console.log(l));
if (args.includes('--prompts-only')) process.exit(0);
if (!process.env.F13_API_KEY) {
  console.error('F13_API_KEY is not set (see .env).');
  process.exit(1);
}

let manifest: SceneManifest = { scenesVersion: scenes.version, drawn: {} };
try {
  const prev = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as SceneManifest;
  if (prev.scenesVersion === scenes.version) manifest = prev;
} catch {
  /* first run */
}

interface Job {
  key: string;
  file: string;
  prompt: string;
  room?: string;
  face?: boolean;
}
const jobs: Job[] = [];
for (const roomId of ROOM_IDS) {
  for (const el of scenes.rooms[roomId].elements) {
    jobs.push({ key: `${roomId}/${el.id}`, file: `scene-${roomId}-${el.id}.svg`, prompt: el.prompt, room: roomId });
  }
}
for (const id of NPC_IDS) {
  jobs.push({ key: `npc-${id}`, file: `npc-${id}.svg`, prompt: scenes.characters[id].prompt, face: true });
}
const todo = jobs.filter((j) => {
  if (only?.length && !only.some((o) => o === j.key || o === j.room || o === j.file.replace(/\.svg$/, ''))) return false;
  return redraw || !manifest.drawn[j.key];
});
console.log(`drawing ${todo.length} of ${jobs.length} image(s) with F13, prompts verbatim…`);

const started = Date.now();
let ok = 0;
let consecutiveFailures = 0;
const failed: string[] = [];
let aborted = '';
let next = 0;
await Promise.all(
  Array.from({ length: 2 }, async () => {
    while (next < todo.length && !aborted) {
      const job = todo[next++];
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= 5 && !aborted; attempt++) {
        try {
          const { svg, ms } = await drawWithF13(job.prompt);
          // characters keep F13's canvas (the stage sizes them); scene pieces are trimmed to their content
          const out = job.face ? addFaceFeatures(svg).svg : fitViewBox(svg);
          fs.writeFileSync(path.join(dir, job.file), out);
          manifest.drawn[job.key] = { file: job.file, prompt: job.prompt, f13Ms: ms, generatedAt: new Date().toISOString() };
          fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
          ok += 1;
          consecutiveFailures = 0;
          lastErr = null;
          console.log(`✓ ${job.key.padEnd(34)} ${Math.round(ms / 1000)}s${attempt > 1 ? ` (attempt ${attempt})` : ''}`);
          break;
        } catch (err) {
          lastErr = err;
          if (err instanceof F13Error && (err.code === 'key_expired' || err.code === 'not_configured')) {
            aborted = err.message;
            break;
          }
          // F13 is flaky: fast "could not be made" failures often succeed a few seconds later
          await new Promise((r) => setTimeout(r, 4000 * attempt));
        }
      }
      if (lastErr) {
        consecutiveFailures += 1;
        failed.push(job.key);
        console.log(`✗ ${job.key.padEnd(34)} ${lastErr instanceof Error ? lastErr.message : lastErr}`);
        if (consecutiveFailures >= 8 && !aborted) aborted = 'F13 failed 8 images in a row (5 attempts each); it looks down. Run again later to draw the rest.';
      }
    }
  })
);

console.log(`done in ${Math.round((Date.now() - started) / 1000)}s — ${ok}/${todo.length} drawn, ${Object.keys(manifest.drawn).length}/${jobs.length} total`);
if (failed.length) console.log(`not drawn (run again to retry only these): ${failed.join(', ')}`);
if (aborted) console.log(`stopped: ${aborted}`);
process.exit(ok === todo.length ? 0 : 1);
