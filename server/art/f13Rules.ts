/**
 * The single F13 Espresso rulebook shared by the art director (master) and the
 * prompt reviewer, so both agents judge prompts against the same facts.
 *
 * These rules come from the F13 Espresso API guide plus live probes:
 * - every request returns ONE subject, centred on a transparent 1024×688 canvas
 * - the renderer has a fixed flat-vector house style; style words are ignored
 *   (an A/B probe with/without "cartoon caricature, bold outlines, cel shading"
 *   returned byte-identical art)
 * - invented hybrids collapse to the plain real object ("robot that is half
 *   espresso machine" came back as an ordinary espresso machine)
 * - a second character in the same request is dropped
 * - a room comes back as a frontal architectural set piece, not an interior
 */
export const F13_RULEBOOK = `F13 ESPRESSO RENDERER — HARD FACTS
1. One request = ONE subject drawn alone on a transparent background (1024x688). No scenery behind it.
2. Name ONE concrete, real-world thing: a person, an animal, an object, a machine, a piece of architecture.
3. Only physical, visible attributes change the result: clothing and its colours, hair, facial hair, body build, held items, pose, view (front view / three-quarter view), material, colour, state (e.g. "overflowing with milk foam").
4. Style words are IGNORED and must be left out: cartoon, caricature, comic, cel-shaded, outlines, vibrant, Saturday-morning, illustration, vector, art style, cute, goofy, exaggerated proportions.
5. Never ask for two characters, a crowd, or "X and Y interacting". Extra characters are silently dropped. A person may hold or stand beside ONE object.
6. Never invent hybrids or impossible objects ("a robot made of an espresso machine"). They collapse to the plainest real object. Use a real thing that already looks the part (e.g. "a friendly white toy robot with a round screen face").
7. Rooms come back as a frontal architectural set piece (a facade, a counter, a doorway, a wall unit), not an interior with depth. Describe the defining fixture of the room, seen from the front.
8. Do not request readable words, signs, logos, captions or speech bubbles.
9. Words like "chart", "diagram", "map", "flowchart", "labelled" switch the renderer to diagram/chart/map mode. Never use them for game art.
10. Greetings, abstract ideas or emotions with no visible thing return an error (422). Always name something drawable.
11. Keep prompts to one sentence, about 12–40 words. Family-friendly content only.
12. A character must be described with the SAME physical traits every time it appears, so drawings of it stay recognisable.
13. People are drawn from roughly the waist up even when "full body" is asked; put the personality in the face, outfit and held item.
14. Identical subject words give an identical drawing. A panel subject must differ from an existing sprite (add a different object, state or setting fixture), or it just repeats that sprite.
15. Machines read as characters only when the subject noun is already a character-like thing ("a toy robot", "a humanoid robot"). A machine described by shape or function ("cylindrical wheeled service robot", "smart speaker", "kiosk") comes back as a faceless appliance: details like screen faces, eyes or expressions on it are dropped.
16. A plain piece of furniture alone (a bare table) reads as empty. Prefer a set piece with clutter, colour and personality.
17. Small objects placed ON or BESIDE a larger thing are often dropped ("a podium holding a loaf" draws only the podium). Make the thing you care about the subject, and use its own state or container for context ("a sourdough loaf under a glass cake dome").`;

/** Words the renderer ignores; the reviewer strips them and the pipeline double-checks. */
export const IGNORED_STYLE_WORDS = [
  'cartoon',
  'caricature',
  'comic',
  'cel-shaded',
  'cel shading',
  'outline',
  'outlines',
  'saturday-morning',
  'illustration',
  'vector',
  'art style',
  'stylized',
  'stylised',
];

/** Words that flip F13 out of "drawing" mode. */
export const MODE_SWITCH_WORDS = ['chart', 'diagram', 'map of', 'flowchart', 'labelled', 'labeled'];

/** Cheap deterministic lint used as a safety net after the reviewer. */
export function lintF13Prompt(prompt: string): string[] {
  const issues: string[] = [];
  const lower = prompt.toLowerCase();
  for (const w of IGNORED_STYLE_WORDS) {
    if (new RegExp(`\\b${w.replace(/[-\s]/g, '[-\\s]')}\\b`).test(lower)) issues.push(`style word "${w}" is ignored by F13`);
  }
  for (const w of MODE_SWITCH_WORDS) {
    if (lower.includes(w)) issues.push(`"${w}" switches F13 into chart/diagram/map mode`);
  }
  const words = prompt.trim().split(/\s+/).length;
  if (words < 4) issues.push('prompt too short to name a concrete subject');
  if (words > 70) issues.push('prompt too long; keep it to one sentence');
  return issues;
}

/** Remove ignored style words so a prompt that slipped through still renders cleanly. */
export function stripStyleWords(prompt: string): string {
  let out = prompt;
  for (const w of IGNORED_STYLE_WORDS) {
    out = out.replace(new RegExp(`\\b${w.replace(/[-\s]/g, '[-\\s]')}\\b`, 'gi'), '');
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .replace(/\ba\s+of\b/gi, 'a')
    .trim();
}
