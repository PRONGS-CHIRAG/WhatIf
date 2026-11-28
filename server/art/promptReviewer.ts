import { ThinkingLevel, Type } from '@google/genai';
import { ART_REVIEWER_MODEL, getGeminiClient } from '../models.js';
import { bibleBrief } from './artDirector.js';
import { F13_RULEBOOK, lintF13Prompt, stripStyleWords } from './f13Rules.js';
import type { NpcId } from '../../src/types/game.js';
import type { ReviewRound, ReviewTrail, WorldBible } from './worldTypes.js';

/**
 * Prompt reviewer (Gemini 4 Hydrogen). Every F13 prompt passes through here
 * before any image is generated. It checks the prompt against the F13
 * rulebook, the world bible (character consistency) and the asset's purpose.
 */

const REVIEWER_SYSTEM = `You are the Prompt Reviewer for the "VaultBreach" art pipeline. Images are drawn by the F13 Espresso renderer. You review a prompt BEFORE it is sent, and only approve prompts that will produce the intended, on-model picture.

${F13_RULEBOOK}

First, predict the drawing: apply every rule above (especially 5, 7, 13-17) and write predictedDrawing, a blunt literal description of what F13 will ACTUALLY draw from these words: which single subject survives, what gets dropped, and whether it will read as the intended thing (e.g. "a plain white cylinder on wheels with a dark round panel; no face; reads as an appliance, not a character").
Then compare predictedDrawing with PURPOSE. If the predicted drawing would not deliver the purpose at a glance (looks empty, generic, faceless, wrong subject, duplicates a cutout), the verdict is revise.

Check, in order:
A. F13 rules: one concrete subject, no second character, no hybrids, no style words, no text/signs, no chart/diagram/map words, drawable (no 422), 12-40 words.
B. Consistency: if a cast character is drawn, their model-sheet traits (outfit, colours, hair, signature item) are present and not contradicted.
C. Purpose: the subject clearly delivers the stated purpose and the game's comedy, and reads at a glance.
D. Family-friendly.
E. Composition: characters listed as COMPOSITED CUTOUTS are already placed in the panel as separate sprites. The prompt must NOT draw them (that duplicates them); it should draw the other thing the panel needs.
Approve only if all checks pass. If not, list each concrete issue and give revisedPrompt: a corrected prompt that fixes them all while keeping the intent.
Score 1-10 how well the prompt will render.`;

export async function reviewPrompt(params: {
  bible: WorldBible;
  assetLabel: string;
  purpose: string;
  prompt: string;
  /** characters shown beside this subject as separate cutouts */
  castIds?: NpcId[];
}): Promise<ReviewRound> {
  const lint = lintF13Prompt(params.prompt);
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: ART_REVIEWER_MODEL,
    contents: `${bibleBrief(params.bible)}

ASSET: ${params.assetLabel}
PURPOSE: ${params.purpose}
COMPOSITED CUTOUTS: ${params.castIds?.length ? `${params.castIds.join(', ')} (already in the panel; do not draw them in this subject)` : 'none'}
PROMPT UNDER REVIEW: "${params.prompt}"
${lint.length ? `AUTOMATED LINT FOUND:\n${lint.map((l) => `- ${l}`).join('\n')}` : ''}`,
    config: {
      systemInstruction: REVIEWER_SYSTEM,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          predictedDrawing: { type: Type.STRING },
          verdict: { type: Type.STRING, enum: ['approve', 'revise'] },
          score: { type: Type.INTEGER },
          issues: { type: Type.ARRAY, items: { type: Type.STRING } },
          revisedPrompt: { type: Type.STRING },
        },
        required: ['predictedDrawing', 'issues', 'verdict', 'score'],
        propertyOrdering: ['predictedDrawing', 'issues', 'verdict', 'score', 'revisedPrompt'],
      },
    },
  });
  const parsed = JSON.parse(response.text || '{}') as Partial<ReviewRound>;
  const predictedDrawing = typeof parsed.predictedDrawing === 'string' ? parsed.predictedDrawing : undefined;
  const issues = [...(Array.isArray(parsed.issues) ? parsed.issues.map(String) : [])];
  // the deterministic lint is authoritative: a prompt with lint issues is never approved
  for (const l of lint) if (!issues.some((i) => i.toLowerCase().includes(l.split('"')[1] ?? l))) issues.push(l);
  const verdict = parsed.verdict === 'approve' && lint.length === 0 ? 'approve' : 'revise';
  return {
    prompt: params.prompt,
    verdict,
    score: Math.max(1, Math.min(10, Number(parsed.score) || (verdict === 'approve' ? 7 : 4))),
    issues: verdict === 'approve' ? issues : issues.length ? issues : ['reviewer requested a revision'],
    revisedPrompt: parsed.revisedPrompt ? String(parsed.revisedPrompt).trim() : undefined,
    predictedDrawing,
  };
}

/**
 * Master draft → reviewer → (one master revision → reviewer) → final prompt.
 * Bounded to two review rounds; if the revision is still rejected, the
 * reviewer's own corrected prompt is used.
 */
export async function runReviewLoop(params: {
  bible: WorldBible;
  assetLabel: string;
  purpose: string;
  draft: string;
  castIds?: NpcId[];
  revise: (prompt: string, issues: string[]) => Promise<string>;
}): Promise<ReviewTrail> {
  const rounds: ReviewRound[] = [];
  const first = await reviewPrompt({ ...params, prompt: params.draft });
  rounds.push(first);
  if (first.verdict === 'approve') {
    return finish(rounds, 'master', params.draft);
  }

  let revised: string;
  try {
    revised = await params.revise(params.draft, first.issues);
  } catch {
    revised = first.revisedPrompt || params.draft;
  }
  const second = await reviewPrompt({ ...params, prompt: revised });
  rounds.push(second);
  if (second.verdict === 'approve') {
    return finish(rounds, 'master_revision', revised);
  }
  return finish(rounds, 'reviewer_fix', second.revisedPrompt || first.revisedPrompt || revised);
}

function finish(rounds: ReviewRound[], finalSource: ReviewTrail['finalSource'], prompt: string): ReviewTrail {
  return {
    reviewerModel: ART_REVIEWER_MODEL,
    rounds,
    finalSource,
    finalPrompt: stripStyleWords(prompt),
  };
}
