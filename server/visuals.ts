import type { NpcId, RoomId } from '../src/types/game.js';
import { directScene } from './art/artDirector.js';
import { getBible, renderReviewed } from './art/worldBuilder.js';
import type { ReviewTrail } from './art/worldTypes.js';

/**
 * Live gag panels. Every picture is drawn by F13 only:
 *   game engine's scene brief → master art director (Neon) writes the F13
 *   prompt + composition → reviewer (Hydrogen) approves/fixes it → F13 draws.
 * There is deliberately no non-F13 fallback: if F13 fails, the caller keeps
 * showing the previous panel.
 */

export interface GeneratedVisualResult {
  sourceEngine: 'f13';
  /** the F13 SVG as a data URL (rendered via <img>, so SVG ids never collide) */
  imageUrl: string;
  /** cutouts composited beside the F13 subject */
  castIds: NpcId[];
  prompt: string;
  review: ReviewTrail;
}

export async function generateHeistVisual(params: {
  brief: string;
  title: string;
  roomId: RoomId;
  focusNpcId?: NpcId | null;
}): Promise<GeneratedVisualResult> {
  const started = Date.now();
  const bible = await getBible();
  const direction = await directScene({ bible, ...params });
  const directedAt = Date.now();

  const { svg, trail, f13Ms } = await renderReviewed({
    bible,
    assetLabel: `Live gag panel: ${params.title}`,
    purpose: direction.purpose,
    draft: direction.prompt,
    castIds: direction.castIds,
  });

  const result: GeneratedVisualResult = {
    sourceEngine: 'f13',
    imageUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
    castIds: direction.castIds,
    prompt: trail.finalPrompt,
    review: trail,
  };
  console.log(
    `[art] gag "${params.title}": director ${directedAt - started}ms, review ${trail.rounds
      .map((r) => r.verdict)
      .join('→')} [${trail.finalSource}], F13 ${f13Ms}ms — "${trail.finalPrompt}"`
  );
  return result;
}
