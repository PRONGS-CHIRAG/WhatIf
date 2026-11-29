import fs from 'fs';
import path from 'path';
import { INITIAL_NPCS, INITIAL_ROOMS } from '../../src/data/bankScenario.js';
import { createWorldBible, NPC_IDS, PROP_IDS, reviseAssetPrompt, ROOM_IDS } from './artDirector.js';
import { drawWithF13, F13Error } from './f13Client.js';
import { addFaceFeatures } from './faceFeatures.js';
import { runReviewLoop } from './promptReviewer.js';
import type { NpcId } from '../../src/types/game.js';
import type { ReviewTrail, WorldAssetKind, WorldAssetRecord, WorldBible, WorldManifest } from './worldTypes.js';

/** Generated world art lives here and is served at /world/* (and copied into dist by Vite). */
export const WORLD_DIR = path.resolve(process.cwd(), 'public/world');
const BIBLE_FILE = path.join(WORLD_DIR, 'bible.json');
const MANIFEST_FILE = path.join(WORLD_DIR, 'manifest.json');
const PIPELINE_CONCURRENCY = 4;

interface AssetSpec {
  id: string;
  kind: WorldAssetKind;
  label: string;
  purpose: string;
  /** characters composited beside this subject as cutouts */
  castIds?: NpcId[];
  draft: (bible: WorldBible) => string;
  /** store a master-revised draft back into the bible */
  setDraft: (bible: WorldBible, prompt: string) => void;
}

/** Every picture the world needs. IDs map 1:1 to /world/<id>.svg used by the client. */
export function worldAssetSpecs(): AssetSpec[] {
  const specs: AssetSpec[] = [];
  for (const id of NPC_IDS) {
    const npc = INITIAL_NPCS[id];
    specs.push({
      id: `npc-${id}`,
      kind: 'character',
      label: `Character cutout: ${npc.name}`,
      purpose: `Full-body standing cutout of ${npc.name} (${npc.role}) used on stage and as their portrait. Must match the model sheet and show their personality at a glance.`,
      draft: (b) => b.characters[id].prompt,
      setDraft: (b, p) => {
        b.characters[id].prompt = p;
      },
    });
  }
  for (const id of ROOM_IDS) {
    const room = INITIAL_ROOMS[id];
    specs.push({
      id: `room-${id}`,
      kind: 'room',
      label: `Room set piece: ${room.name}`,
      purpose: `The one defining set piece of the ${room.name} (${room.description}), standing on the painted stage floor so the player instantly knows which room they are in.`,
      draft: (b) => b.rooms[id].prompt,
      setDraft: (b, p) => {
        b.rooms[id].prompt = p;
      },
    });
  }
  for (const roomId of ROOM_IDS) {
    for (const prop of INITIAL_ROOMS[roomId].props) {
      specs.push({
        id: `prop-${prop.id}`,
        kind: 'prop',
        label: `Prop icon: ${prop.label}`,
        purpose: `Small sticker icon for the interactive prop "${prop.label}" (${prop.comedyTooltip}). Must read clearly at 64px.`,
        draft: (b) => b.props[prop.id].prompt,
        setDraft: (b, p) => {
          b.props[prop.id].prompt = p;
        },
      });
    }
  }
  specs.push({
    id: 'key-art',
    kind: 'key_art',
    label: 'Game title emblem',
    purpose: 'The VaultBreach title emblem shown on the briefing screen: one iconic object that sums up a comedy bank heist.',
    draft: (b) => b.keyArt.prompt,
    setDraft: (b, p) => {
      b.keyArt.prompt = p;
    },
  });
  specs.push({
    id: 'scene-opening',
    kind: 'scene',
    label: 'Opening storyboard panel',
    purpose:
      "Subject of the first storyboard panel. Jamie is composited beside it as his own cutout, so the subject is the lobby's star prop: the front desk with its unlocked visitor tablet.",
    castIds: ['jamie'],
    draft: (b) => b.openingScene.prompt,
    setDraft: (b, p) => {
      b.openingScene.prompt = p;
    },
  });
  return specs;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(file: string, data: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function loadBible(): WorldBible | null {
  return readJson<WorldBible>(BIBLE_FILE);
}

let biblePromise: Promise<WorldBible> | null = null;

/** The world bible, created by the master art director on first use and cached on disk. */
export async function getBible(opts: { fresh?: boolean } = {}): Promise<WorldBible> {
  if (!opts.fresh) {
    const cached = loadBible();
    if (cached) return cached;
  }
  if (!biblePromise || opts.fresh) {
    biblePromise = (async () => {
      fs.mkdirSync(WORLD_DIR, { recursive: true });
      console.log('[art] master art director is designing the world bible…');
      const bible = await createWorldBible();
      writeJsonAtomic(BIBLE_FILE, bible);
      console.log(`[art] world bible saved (${path.relative(process.cwd(), BIBLE_FILE)})`);
      return bible;
    })().finally(() => {
      biblePromise = null;
    });
  }
  return biblePromise;
}

/**
 * Master prompt → reviewer loop → F13. A 422 from F13 ("names nothing to
 * draw") sends the prompt back to the master once, through review again.
 */
export async function renderReviewed(params: {
  bible: WorldBible;
  assetLabel: string;
  purpose: string;
  draft: string;
  castIds?: NpcId[];
}): Promise<{ svg: string; trail: ReviewTrail; f13Ms: number }> {
  const revise = (prompt: string, issues: string[]) =>
    reviseAssetPrompt({
      bible: params.bible,
      assetLabel: params.assetLabel,
      purpose: params.purpose,
      prompt,
      issues,
      castIds: params.castIds,
    });

  let trail = await runReviewLoop({ ...params, revise });
  try {
    const { svg, ms } = await drawWithF13(trail.finalPrompt);
    return { svg, trail, f13Ms: ms };
  } catch (err) {
    if (!(err instanceof F13Error) || err.code !== 'unsupported_request') throw err;
    const redraft = await revise(trail.finalPrompt, [`F13 rejected it (422): ${err.message} Name one concrete, drawable thing.`]);
    const retry = await runReviewLoop({ ...params, draft: redraft, revise });
    trail = { ...retry, rounds: [...trail.rounds, ...retry.rounds] };
    const { svg, ms } = await drawWithF13(trail.finalPrompt);
    return { svg, trail, f13Ms: ms };
  }
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    })
  );
}

export interface BuildOptions {
  /** regenerate images even if they exist */
  force?: boolean;
  /** ask the master for a brand-new world bible first (implies force) */
  freshBible?: boolean;
  /** only these asset ids */
  only?: string[];
  /**
   * Art-direction notes per asset id (e.g. after looking at the contact sheet).
   * The master rewrites that asset's prompt from the note, the reviewer checks
   * it, and the asset is redrawn. The bible keeps the new prompt.
   */
  notes?: Record<string, string>;
  log?: (line: string) => void;
}

let buildPromise: Promise<WorldManifest> | null = null;

/** Generate every missing world asset (or all of them with force). Safe to call repeatedly. */
export function ensureWorld(opts: BuildOptions = {}): Promise<WorldManifest> {
  if (buildPromise) return buildPromise;
  buildPromise = buildWorld(opts).finally(() => {
    buildPromise = null;
  });
  return buildPromise;
}

async function buildWorld(opts: BuildOptions): Promise<WorldManifest> {
  const log = opts.log ?? ((l: string) => console.log(`[art] ${l}`));
  fs.mkdirSync(WORLD_DIR, { recursive: true });
  const bible = await getBible({ fresh: opts.freshBible });
  const force = opts.force || opts.freshBible;

  const manifest: WorldManifest = readJson<WorldManifest>(MANIFEST_FILE) ?? { bibleVersion: bible.version, assets: {} };
  manifest.bibleVersion = bible.version;

  const notes = opts.notes ?? {};
  const todo = worldAssetSpecs().filter((spec) => {
    try {
      spec.draft(bible);
    } catch {
      log(`skipping ${spec.id}: the world bible has no prompt for it yet`);
      return false;
    }
    if (notes[spec.id]) return true;
    if (opts.only?.length && !opts.only.includes(spec.id)) return false;
    if (force) return true;
    return !fs.existsSync(path.join(WORLD_DIR, `${spec.id}.svg`));
  });
  if (todo.length === 0) {
    log('world art is complete');
    return manifest;
  }
  log(`generating ${todo.length} asset(s) with F13 (master → reviewer → F13)…`);

  const failures: string[] = [];
  await mapLimit(todo, PIPELINE_CONCURRENCY, async (spec) => {
    try {
      let draft = spec.draft(bible);
      const note = notes[spec.id];
      if (note) {
        draft = await reviseAssetPrompt({
          bible,
          assetLabel: spec.label,
          purpose: spec.purpose,
          prompt: draft,
          issues: [`Art-direction note after reviewing the drawn result: ${note}`],
          castIds: spec.castIds,
        });
        spec.setDraft(bible, draft);
        writeJsonAtomic(BIBLE_FILE, bible);
        log(`✎ ${spec.id}  master rewrote from note: "${draft}"`);
      }
      const { svg, trail, f13Ms } = await renderReviewed({
        bible,
        assetLabel: spec.label,
        purpose: spec.purpose,
        draft,
        castIds: spec.castIds,
      });
      const file = `${spec.id}.svg`;
      // F13 often leaves faces blank; fill in any missing eyes, brows, nose, mouth, ears
      fs.writeFileSync(path.join(WORLD_DIR, file), spec.kind === 'character' ? addFaceFeatures(svg).svg : svg);
      const record: WorldAssetRecord = {
        id: spec.id,
        kind: spec.kind,
        file,
        url: `/world/${file}`,
        review: trail,
        f13Ms,
        generatedAt: new Date().toISOString(),
      };
      manifest.assets[spec.id] = record;
      writeJsonAtomic(MANIFEST_FILE, manifest);
      const verdicts = trail.rounds.map((r) => `${r.verdict}(${r.score})`).join(' → ');
      log(`✓ ${spec.id}  review: ${verdicts}  [${trail.finalSource}]  F13 ${Math.round(f13Ms / 1000)}s`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${spec.id}: ${message}`);
      log(`✗ ${spec.id}: ${message}`);
      if (err instanceof F13Error && (err.code === 'key_expired' || err.code === 'not_configured')) throw err;
    }
  });

  if (failures.length) log(`${failures.length} asset(s) failed; run again to retry only those.`);
  return manifest;
}
