/**
 * F13 often draws people with a blank skin-coloured face: the SVG has a
 * `<!--face-->` part (and sometimes `<!--ear-->`) but no eyes, nose or mouth.
 * This adds whatever features are missing, sized and placed from the face
 * part's bounding box, so every character has eyes, eyebrows, a nose, a mouth
 * and ears. Idempotent: an SVG that already has the overlay is left alone.
 */

const MARKER = 'data-face-features="1"';

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Labelled parts in F13 output: `<!--label--><path ... d="..." fill="#hex" />`. */
function labelledPaths(svg: string): Array<{ label: string; d: string; fill: string }> {
  const out: Array<{ label: string; d: string; fill: string }> = [];
  const re = /<!--([^>]*?)-->\s*<path\b([^>]*)\/?>/g;
  for (const m of svg.matchAll(re)) {
    const attrs = m[2];
    const d = attrs.match(/\sd="([^"]*)"/)?.[1];
    if (!d) continue;
    out.push({ label: m[1].trim().toLowerCase(), d, fill: attrs.match(/\sfill="(#[0-9a-fA-F]{3,8})"/)?.[1] ?? '#e8b496' });
  }
  return out;
}

/** Bounding box of an absolute-coordinate path (F13 emits M/L/C/Z with absolute pairs). */
function pathBox(d: string): Box | null {
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
  if (nums.length < 4) return null;
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i + 1 < nums.length; i += 2) {
    box.x0 = Math.min(box.x0, nums[i]);
    box.x1 = Math.max(box.x1, nums[i]);
    box.y0 = Math.min(box.y0, nums[i + 1]);
    box.y1 = Math.max(box.y1, nums[i + 1]);
  }
  return Number.isFinite(box.x0) ? box : null;
}

function darken(hex: string, f: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

const r = (n: number) => n.toFixed(1);

const HEAD_SKIN = /^(face|head|forehead|cheek|cheeks|chin|jaw)$/;

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function colourDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

export interface FaceResult {
  svg: string;
  /** features that were added (empty when nothing was missing or no face was found) */
  added: string[];
}

export function addFaceFeatures(svg: string): FaceResult {
  if (svg.includes(MARKER)) return { svg, added: [] };
  const parts = labelledPaths(svg);
  const faces = parts.filter((p) => p.label === 'face' || p.label === 'head');
  if (faces.length === 0) return { svg, added: [] };

  // F13 sometimes splits the head into face / forehead / cheek parts: their union is the head
  let face = faces[0];
  let box: Box | null = null;
  let bestArea = -1;
  for (const p of parts.filter((x) => HEAD_SKIN.test(x.label))) {
    const b = pathBox(p.d);
    if (!b) continue;
    box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
    const area = (b.x1 - b.x0) * (b.y1 - b.y0);
    if (faces.includes(p) && area > bestArea) {
      face = p;
      bestArea = area;
    }
  }
  if (!box) return { svg, added: [] };

  // a part labelled "eye" that is skin-coloured is mislabelled skin, not an eye
  const isSkin = (fill: string) => colourDistance(fill, face.fill) < 40;
  // whole words only: "clipboard clip" must not count as a lip, "eyeglass frame" not as an eye
  const has = (...words: string[]) =>
    parts.some(
      (p) =>
        // ears, noses and lips are skin-toned; only an "eye" in skin colour is a mislabel
        !(words.includes('eye') && isSkin(p.fill)) &&
        p.label.split(/[\s_-]+/).some((t) => words.some((w) => t === w || t === `${w}s`))
    );
  const w = box.x1 - box.x0;
  // the face part sometimes runs down into the neck, so size the head from its width
  const h = Math.min(box.y1 - box.y0, w * 1.35);
  const cx = (box.x0 + box.x1) / 2;
  // glasses (or real eyes) F13 did draw fix the eye line; the rest hangs off it
  const near = (b: Box | null): b is Box => Boolean(b) && b!.y0 >= box!.y0 - w * 0.2 && b!.y1 <= box!.y1;
  const glasses = parts.filter((p) => /\b(eyeglass|eyeglasses|glasses|spectacles)\b/.test(p.label)).map((p) => pathBox(p.d)).filter(near);
  const eyes = parts.filter((p) => /\b(eye|eyes)\b/.test(p.label) && !isSkin(p.fill)).map((p) => pathBox(p.d)).filter(near);
  const anchor = glasses.length ? glasses : eyes;
  const eyeLine = anchor.length
    ? anchor.reduce((sum, b) => sum + (b.y0 + b.y1) / 2, 0) / anchor.length
    : box.y0 + h * 0.45;
  const at = (fy: number) => eyeLine + h * (fy - 0.45);
  const ink = '#2a1d17';
  const skinShade = darken(face.fill, 0.78);
  const lip = darken(face.fill, 0.62);
  const stroke = Math.max(1.2, w * 0.035);
  const els: string[] = [];
  const behind: string[] = [];
  const added: string[] = [];

  if (!has('ear')) {
    const ry = h * 0.11;
    const rx = w * 0.07;
    for (const side of [-1, 1]) {
      const ex = side < 0 ? box.x0 - rx * 0.3 : box.x1 + rx * 0.3;
      behind.push(`<ellipse cx="${r(ex)}" cy="${r(at(0.5))}" rx="${r(rx)}" ry="${r(ry)}" fill="${face.fill}" stroke="${skinShade}" stroke-width="${r(stroke * 0.6)}" />`);
    }
    added.push('ears');
  }
  if (!has('eyebrow', 'brow')) {
    for (const side of [-1, 1]) {
      const x = cx + side * w * 0.2;
      els.push(`<path d="M${r(x - w * 0.1)} ${r(at(0.36))} Q${r(x)} ${r(at(0.31))} ${r(x + w * 0.1)} ${r(at(0.36))}" fill="none" stroke="${ink}" stroke-width="${r(stroke)}" stroke-linecap="round" />`);
    }
    added.push('eyebrows');
  }
  if (!has('eye')) {
    const ew = w * 0.085;
    for (const side of [-1, 1]) {
      const x = cx + side * w * 0.2;
      els.push(`<ellipse cx="${r(x)}" cy="${r(at(0.45))}" rx="${r(ew)}" ry="${r(ew * 0.72)}" fill="#ffffff" stroke="${ink}" stroke-width="${r(stroke * 0.5)}" />`);
      els.push(`<circle cx="${r(x)}" cy="${r(at(0.455))}" r="${r(ew * 0.48)}" fill="${ink}" />`);
      els.push(`<circle cx="${r(x + ew * 0.18)}" cy="${r(at(0.44))}" r="${r(ew * 0.15)}" fill="#ffffff" />`);
    }
    added.push('eyes');
  }
  if (!has('nose')) {
    els.push(`<path d="M${r(cx)} ${r(at(0.5))} Q${r(cx - w * 0.07)} ${r(at(0.62))} ${r(cx)} ${r(at(0.64))} Q${r(cx + w * 0.04)} ${r(at(0.645))} ${r(cx + w * 0.06)} ${r(at(0.62))}" fill="none" stroke="${skinShade}" stroke-width="${r(stroke)}" stroke-linecap="round" />`);
    added.push('nose');
  }
  if (!has('mouth', 'lip')) {
    els.push(`<path d="M${r(cx - w * 0.15)} ${r(at(0.74))} Q${r(cx)} ${r(at(0.83))} ${r(cx + w * 0.15)} ${r(at(0.74))}" fill="none" stroke="${lip}" stroke-width="${r(stroke * 1.1)}" stroke-linecap="round" />`);
    added.push('mouth');
  }
  if (els.length === 0 && behind.length === 0) return { svg, added: [] };

  let out = svg;
  if (behind.length) {
    // ears go just before the face's component, so the face and hair cover their inner half
    const faceAt = out.search(/<!--\s*(face|head)\s*-->/i);
    const groupAt = faceAt >= 0 ? out.lastIndexOf('<g id="component-', faceAt) : -1;
    const ears = `<g data-face-ears="1"><!--added ears-->${behind.join('')}</g>\n`;
    out = groupAt >= 0 ? out.slice(0, groupAt) + ears + out.slice(groupAt) : out.replace(/<\/svg>\s*$/i, `${ears}</svg>`);
  }
  const group = `<g id="face-features" ${MARKER}><!--added face features-->${els.join('')}</g>\n`;
  return { svg: out.replace(/<\/svg>\s*$/i, `${group}</svg>`), added };
}
