/**
 * Add any missing eyes, eyebrows, nose, mouth and ears to the cast's F13
 * drawings (public/world/npc-*.svg). Safe to re-run: already-finished files
 * are skipped. world:scenes runs this automatically after redrawing a character.
 *
 *   npm run world:faces
 */
import fs from 'fs';
import path from 'path';
import { NPC_IDS } from '../server/art/artDirector.js';
import { addFaceFeatures } from '../server/art/faceFeatures.js';

const dir = path.resolve(process.cwd(), 'public/world');
for (const id of NPC_IDS) {
  const file = path.join(dir, `npc-${id}.svg`);
  if (!fs.existsSync(file)) continue;
  const { svg, added } = addFaceFeatures(fs.readFileSync(file, 'utf8'));
  if (added.length) fs.writeFileSync(file, svg);
  console.log(`${`npc-${id}`.padEnd(14)} ${added.length ? `added ${added.join(', ')}` : 'complete'}`);
}
