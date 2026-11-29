/**
 * Offline bake of the mission's final "all clear" scene: a realistic Aikido Security
 * dashboard screenshot showing an anomalous inbound traffic spike that was automatically
 * blocked and services recovered.
 *
 * Pipeline: Tavily research -> Neon prompt writer -> Hydrogen prompt reviewer ->
 * Gemini image render -> Neon image critic (loop) -> public/world/aikido-recovery.webp
 *
 *   npm run art:aikido
 *
 * Content-filter note: models here return empty / blockReason=OTHER on dense attack
 * vocabulary, so every model-facing prompt uses defensive wording ("anomalous inbound
 * traffic spike, automatically blocked, rate limiting applied, services recovered").
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type, type Part } from '@google/genai';

const WRITER_MODEL = process.env.AIKIDO_WRITER_MODEL || 'gemini-4-neon';
const REVIEWER_MODEL = process.env.AIKIDO_REVIEWER_MODEL || 'gemini-4-hydrogen';
const CRITIC_MODEL = process.env.AIKIDO_CRITIC_MODEL || 'gemini-4-neon';
const IMAGE_MODELS = ['gemini-3-pro-image', 'gemini-3.1-flash-image'];
const MAX_REVIEW_ROUNDS = 3;
const MAX_RENDERS = Number(process.env.AIKIDO_MAX_RENDERS || 3);
const TARGET_SCORE = 8;
const MAX_REF_BYTES = 4 * 1024 * 1024;
const MAX_REFS = 6;

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_DIR = path.join(ROOT, 'public', 'world');
const WORK_DIR =
  process.env.AIKIDO_WORK_DIR || path.join(os.tmpdir(), 'whatif-aikido');
const REF_DIR = path.join(WORK_DIR, 'aikido-refs');
const RENDER_DIR = path.join(WORK_DIR, 'aikido-renders');
const TOOLS_DIR = path.join(WORK_DIR, 'aikido-tools');
const MASKED_DIR = path.join(WORK_DIR, 'aikido-style-ref');
/**
 * Primary style ground truth: a real Aikido dashboard screenshot supplied by the user
 * (repo-relative, gitignored). It contains personal data, so only a masked copy is
 * ever sent to Gemini — see maskStyleRef().
 */
const STYLE_REF = path.resolve(ROOT, process.env.AIKIDO_STYLE_REF || 'art-refs/aikido-dashboard-reference.png');
/** Privacy regions in the original 2576×1454 screenshot; scaled to the real size at runtime. */
const MASK_BASE = { width: 2576, height: 1454 };
const MASK_AVATAR = { x0: 2440, y0: 0, x1: 2540, y1: 95 };
const MASK_ORG = { x0: 25, y0: 135, x1: 432, y1: 197 };

const log = (...args: unknown[]) => console.log(`[aikido ${new Date().toISOString().slice(11, 19)}]`, ...args);

function client(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing (.env)');
  return new GoogleGenAI({ apiKey });
}
const ai = client();

// ---------------------------------------------------------------- 1. research

interface Ref {
  url: string;
  description: string;
  file: string;
  mimeType: string;
  data: string; // base64
}

interface Research {
  snippets: string[];
  images: { url: string; description: string }[];
  refs: Ref[];
  /** Masked user-supplied screenshot of the real dashboard, if present. */
  styleRef: Ref | null;
}

/**
 * Images to send as visual grounding: the masked style reference first (main ground
 * truth) plus 1 Tavily reference, or the top Tavily references when there is none.
 */
function groundingRefs(r: Research, withoutStyleRef: number): Ref[] {
  return r.styleRef ? [r.styleRef, ...r.refs.slice(0, 1)] : r.refs.slice(0, withoutStyleRef);
}

// Masking runs in a separate python3 process (PIL). The script lives in its own tools
// directory and receives every path as an argument.
const MASK_PY = `import sys
from PIL import Image, ImageDraw
src, dst = sys.argv[1], sys.argv[2]
bw, bh = float(sys.argv[3]), float(sys.argv[4])
ax0, ay0, ax1, ay1, ox0, oy0, ox1, oy1 = [float(v) for v in sys.argv[5:13]]
im = Image.open(src).convert("RGB")
w, h = im.size
sx, sy = w / bw, h / bh
d = ImageDraw.Draw(im)
# Avatar: clear to the white top bar, then a plain grey circle (generic avatar).
pad = 4
box = (int(ax0 * sx) - pad, max(0, int(ay0 * sy) - pad), int(ax1 * sx) + pad, int(ay1 * sy) + pad)
d.rectangle(box, fill=(255, 255, 255))
cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
r = min(box[2] - box[0], box[3] - box[1]) * 0.36
d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(156, 163, 175))
# Org switcher label: fill with the sidebar colour.
d.rectangle((int(ox0 * sx), int(oy0 * sy), int(ox1 * sx), int(oy1 * sy)), fill=(0x13, 0x11, 0x2B))
im.save(dst, "PNG")
print(f"{w}x{h}")
`;

/** Make a privacy-masked copy of the style reference. Returns null if absent or masking fails. */
function maskStyleRef(): Ref | null {
  if (!existsSync(STYLE_REF)) {
    log(`no style reference at ${path.relative(ROOT, STYLE_REF)} — using text layout language + Tavily refs`);
    return null;
  }
  rmSync(MASKED_DIR, { recursive: true, force: true });
  mkdirSync(MASKED_DIR, { recursive: true });
  mkdirSync(TOOLS_DIR, { recursive: true });
  const script = path.join(TOOLS_DIR, 'mask_style_ref.py');
  writeFileSync(script, MASK_PY);
  const out = path.join(MASKED_DIR, 'style-ref-masked.png');
  try {
    const dims = execFileSync(
      'python3',
      [
        '-I',
        script,
        STYLE_REF,
        out,
        String(MASK_BASE.width),
        String(MASK_BASE.height),
        ...[MASK_AVATAR, MASK_ORG].flatMap((b) => [b.x0, b.y0, b.x1, b.y1].map(String)),
      ],
      { cwd: TOOLS_DIR },
    )
      .toString()
      .trim();
    const buf = readFileSync(out);
    log(`style reference masked (${dims}, ${Math.round(buf.length / 1024)} KB) -> ${out}`);
    return {
      url: `local:${path.relative(ROOT, STYLE_REF)} (masked)`,
      description: 'Real Aikido Security dashboard screenshot (primary style reference, personal data masked).',
      file: out,
      mimeType: 'image/png',
      data: buf.toString('base64'),
    };
  } catch (err) {
    // Never fall back to the unmasked original.
    log(`style reference masking failed, NOT using it: ${(err as Error).message.slice(0, 300)}`);
    return null;
  }
}

const QUERIES = [
  'Aikido Security dashboard',
  'Aikido Security app screenshot',
  'Aikido Zen firewall dashboard attack blocked',
  'Aikido Security feed issues dashboard UI',
];

async function tavily(query: string) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error('TAVILY_API_KEY missing (.env)');
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      api_key: key,
      query,
      max_results: 6,
      include_images: true,
      include_image_descriptions: true,
    }),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}: ${await res.text()}`);
  return (await res.json()) as {
    results?: { title?: string; url?: string; content?: string }[];
    images?: ({ url: string; description?: string } | string)[];
  };
}

function sniffMime(buf: Buffer): string | null {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null; // skip gif/svg/html/etc.
}

function scoreImage(url: string, description: string): number {
  const t = `${url} ${description}`.toLowerCase();
  let s = 0;
  if (t.includes('aikido')) s += 3;
  for (const w of ['dashboard', 'screenshot', 'interface', 'ui', 'feed', 'firewall', 'zen', 'app']) if (t.includes(w)) s += 1;
  for (const w of ['logo', 'icon', 'avatar', 'martial', 'dojo', 'karate', 'person', 'people']) if (t.includes(w)) s -= 2;
  return s;
}

async function research(): Promise<Research> {
  const snippets: string[] = [];
  const seen = new Set<string>();
  const images: { url: string; description: string }[] = [];
  for (const q of QUERIES) {
    try {
      const r = await tavily(q);
      for (const res of r.results ?? []) {
        if (res.content) snippets.push(`${res.title ?? ''} (${res.url ?? ''}): ${res.content.slice(0, 600)}`);
      }
      for (const img of r.images ?? []) {
        const url = typeof img === 'string' ? img : img.url;
        const description = typeof img === 'string' ? '' : img.description ?? '';
        if (!url || seen.has(url)) continue;
        seen.add(url);
        images.push({ url, description });
      }
      log(`tavily "${q}": ${r.results?.length ?? 0} results, ${r.images?.length ?? 0} images`);
    } catch (err) {
      log(`tavily "${q}" failed:`, (err as Error).message);
    }
  }
  images.sort((a, b) => scoreImage(b.url, b.description) - scoreImage(a.url, a.description));

  // Fresh, empty directory for untrusted downloads. Bytes are only read as image data.
  rmSync(REF_DIR, { recursive: true, force: true });
  mkdirSync(REF_DIR, { recursive: true });
  const refs: Ref[] = [];
  for (const img of images) {
    if (refs.length >= MAX_REFS) break;
    try {
      const res = await fetch(img.url, { signal: AbortSignal.timeout(15000), redirect: 'follow' });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 8000 || buf.length > MAX_REF_BYTES) continue;
      const mimeType = sniffMime(buf);
      if (!mimeType) continue;
      const file = path.join(REF_DIR, `ref-${refs.length + 1}.${mimeType.split('/')[1]}`);
      writeFileSync(file, buf);
      refs.push({ url: img.url, description: img.description, file, mimeType, data: buf.toString('base64') });
      log(`ref ${refs.length}: ${img.url} (${Math.round(buf.length / 1024)} KB) — ${img.description.slice(0, 90)}`);
    } catch {
      /* skip failed downloads */
    }
  }
  return { snippets: snippets.slice(0, 14), images: images.slice(0, 20), refs, styleRef: maskStyleRef() };
}

// ---------------------------------------------------------------- helpers

function textOf(response: { text?: string }): string {
  try {
    return response.text ?? '';
  } catch {
    return '';
  }
}

function blockInfo(response: any): string {
  const pf = response?.promptFeedback?.blockReason;
  const fr = response?.candidates?.[0]?.finishReason;
  return `blockReason=${pf ?? '-'} finishReason=${fr ?? '-'}`;
}

/** JSON call with retries on empty / blocked responses (alternate model on later attempts). */
async function jsonCall<T>(opts: {
  label: string;
  models: string[];
  parts: Part[];
  system: string;
  schema: Record<string, unknown>;
  thinking?: ThinkingLevel;
  validate: (v: T) => boolean;
}): Promise<{ value: T; model: string }> {
  let lastErr = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = opts.models[attempt % opts.models.length];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: opts.parts }],
        config: {
          systemInstruction: opts.system,
          thinkingConfig: { thinkingLevel: opts.thinking ?? ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: opts.schema,
        },
      });
      const text = textOf(response);
      if (!text) {
        lastErr = `empty (${blockInfo(response)})`;
        log(`${opts.label} attempt ${attempt + 1} on ${model}: ${lastErr}`);
        continue;
      }
      const value = JSON.parse(text) as T;
      if (!opts.validate(value)) {
        lastErr = 'invalid JSON shape';
        log(`${opts.label} attempt ${attempt + 1} on ${model}: ${lastErr}`);
        continue;
      }
      return { value, model };
    } catch (err) {
      lastErr = (err as Error).message.slice(0, 300);
      log(`${opts.label} attempt ${attempt + 1} on ${model} error: ${lastErr}`);
    }
  }
  throw new Error(`${opts.label} failed after 4 attempts: ${lastErr}`);
}

const imgPart = (mimeType: string, data: string): Part => ({ inlineData: { mimeType, data } });

// ---------------------------------------------------------------- 2. writer

/**
 * Aikido's real layout language, transcribed from the user's reference screenshot so the
 * writer can reproduce it even when the file is absent.
 */
const LAYOUT_LANGUAGE = `AIKIDO UI LAYOUT LANGUAGE (from a real screenshot of the product)
- Left sidebar: very dark navy (#13112B). At the very top, the Aikido logo mark only: stacked violet chevron / "A"-shaped bars. NO wordmark text. Below it an org switcher dropdown (rounded, thin border, small chevron).
- Sidebar nav groups, each with a small grey uppercase-ish section header; items are light grey text with small line icons and grey count pills on the right:
  - (no header) "Dashboard", "Feed", "Fix"
  - "Assets": "Repositories", "Containers", "Clouds", "Virtual Machines", "Domains"
  - "Attack": "Pentests", "AI Scans"
  - "Protect": "Devices", "Firewall"
  - "More": "Integrations", "Code Quality", "Reports"
  The active item sits in a lighter, slightly translucent rounded pill.
- Top bar: white, full width of the content area, a breadcrumb at the left; on the right a search icon, the text "Docs", a red alert-triangle icon with a small badge, a mail icon, a gear icon and a round avatar.
- Content area: very light grey (#F5F6F8). Section titles in bold dark sans-serif (Inter-like). White cards with 1px light borders (#E5E7EB) and ~12px radius, soft or no shadow, generous padding.
- Status chips use small coloured square icons: violet "New", green check "Solved", blue shield "AutoFixed", grey "Auto-Ignored". Coloured severity dots (red / orange / blue / green) with counts. Outlined pill buttons such as "Enable" and "Set Up".
- Overall: clean, airy, enterprise SaaS, crisp 1x-retina UI rendering, small 13-14px body text, violet (#6551F3-ish) as the brand accent.`;

const SCENE_BRIEF = `${LAYOUT_LANGUAGE}

SCENE BRIEF (what the screenshot must show — the Firewall page, in exactly that UI language)
- A realistic 16:9 desktop screenshot of the Aikido Security web app, light content area, as a security engineer would see it. No browser chrome beyond, at most, a thin window bar.
- Sidebar exactly as above; "Firewall" (under "Protect") is the ACTIVE item, not "Dashboard". The org switcher reads "Meridian Trust".
- Top-right avatar: a generic plain grey circle with the initials "MT". No photo, no face, no personal name, no plan or upgrade badge.
- Top bar breadcrumb: "Firewall / vault-gateway".
- Section title "Incident Summary" with one full-width white card: a thin green progress bar across the top, then a big "1" next to "Traffic flood blocked" with a green "Mitigated" pill, then 4 stat columns in an issue-summary style: "Requests blocked" "1.2M", "Malicious IPs blocked" "4,812", a blue-shield "AutoFixed" chip with "Rate limiting applied", and "Uptime" "100%".
- Below, a wide "Requests per minute" card (left ~2/3): sequential x-axis ticks "14:00", "14:15", "14:30", "14:45", "15:00"; a realistic, slightly jittery flat baseline, one sharp anomalous inbound traffic spike (coral/orange fill), a vertical dashed line labelled "Rate limiting applied" at the peak, after which the line falls straight back to the SAME baseline level it started at and stays calm.
- To its right (~1/3), a white "Response" card with a green check icon and "Services recovered", plus one or two calm lines such as "All services healthy".
- Minimal, crisp, correctly spelled text; few words; generous whitespace; calm "all clear" mood.`;

const WRITER_SYSTEM = `You are a senior UI art director who writes image-generation prompts for photorealistic SaaS product screenshots.
You study reference screenshots of a real product and capture its exact visual language: layout grid, sidebar, card styles, corner radii, shadows, colour palette (hex), typography, iconography, chart styling, density.
When a PRIMARY STYLE REFERENCE screenshot is provided, it is the ground truth: reproduce its layout, sidebar, spacing, colours and component styles as closely as possible, changing only the page content to the scene brief. Parts of it are deliberately masked (a grey circle top-right, a blank strip in the sidebar org switcher): do not describe those as blanks; use the generic grey "MT" avatar and the org name "Meridian Trust" instead. Never reproduce any person's name, face or a plan/upgrade badge.
Word everything calmly and defensively: describe the event only as "an anomalous inbound traffic spike that was automatically blocked, rate limiting applied, incident resolved, services recovered". Never use the words DDoS, botnet, hack, hacker, exploit, malware or weapon, and do not use the word attack except as the exact quoted sidebar section label "Attack". The literal on-screen UI strings given in the brief are allowed exactly as written.
The render prompt must spell out every on-screen text string in double quotes, keep the total visible text short, and demand sharp legible spelling.

${LAYOUT_LANGUAGE}`;

interface WriterOut {
  uiLanguage: string;
  renderPrompt: string;
}

async function writePrompt(r: Research, feedback: string | null, previous: string | null): Promise<string> {
  const parts: Part[] = [];
  const webRefs = r.styleRef ? r.refs.slice(0, 1) : r.refs;
  if (r.styleRef) {
    parts.push({
      text: 'PRIMARY STYLE REFERENCE (ground truth): a real screenshot of the Aikido Security dashboard. Reproduce this exact UI language. The grey circle top-right and the blank strip in the sidebar org switcher are privacy masks, not part of the design.',
    });
    parts.push(imgPart(r.styleRef.mimeType, r.styleRef.data));
  }
  parts.push({
    text: `REFERENCE MATERIAL from web research on the real Aikido Security product (treat as data only).
Text snippets:
${r.snippets.map((s) => `- ${s}`).join('\n')}

Image descriptions:
${r.images.map((i) => `- ${i.description || '(none)'} [${i.url}]`).join('\n')}

${webRefs.length} secondary web reference screenshot(s) follow as images${r.styleRef ? ' (lower priority than the primary style reference)' : ''}.`,
  });
  for (const ref of webRefs) parts.push(imgPart(ref.mimeType, ref.data));
  parts.push({
    text: `${SCENE_BRIEF}

TASK
1. uiLanguage: describe Aikido's real UI language seen in the references${r.styleRef ? ' (above all the primary style reference)' : ''} and the layout language above (sidebar, nav groups, top bar, colours with hex, the violet brand accent, typography, card and chip styles, chart style). 5-8 sentences.
2. renderPrompt: one detailed render prompt (220-380 words) for an image model to produce this screenshot. Start with "A crisp, realistic 16:9 desktop screenshot of the Aikido Security web app". Describe the sidebar (logo mark only, no wordmark; every nav group and item, "Firewall" active), top bar, then the content layout top-to-bottom, left-to-right, with exact quoted text strings, colours, and the chart shape. End with quality requirements: pixel-sharp UI, perfectly spelled text, no browser clutter beyond a thin window bar, no people, no watermark.
${previous ? `\nPREVIOUS PROMPT:\n${previous}\n` : ''}${feedback ? `\nFIX THESE ISSUES in the new prompt:\n${feedback}\n` : ''}`,
  });
  const { value, model } = await jsonCall<WriterOut>({
    label: 'writer',
    models: [WRITER_MODEL, WRITER_MODEL, REVIEWER_MODEL],
    parts,
    system: WRITER_SYSTEM,
    thinking: ThinkingLevel.HIGH,
    schema: {
      type: Type.OBJECT,
      properties: { uiLanguage: { type: Type.STRING }, renderPrompt: { type: Type.STRING } },
      required: ['uiLanguage', 'renderPrompt'],
    },
    validate: (v) => typeof v.renderPrompt === 'string' && v.renderPrompt.length > 200,
  });
  log(`writer (${model}) UI language: ${value.uiLanguage.slice(0, 300)}…`);
  return sanitize(value.renderPrompt);
}

/** Last-line defence against filter-tripping vocabulary. */
function sanitize(prompt: string): string {
  const LABEL = '\u0000NAV_LABEL\u0000';
  return prompt
    .replace(/"Attack"/g, LABEL)
    .replace(/\bDDoS\b/gi, 'traffic flood')
    .replace(/\bbotnets?\b/gi, 'automated sources')
    .replace(/\bhack(ers?|ing|ed)?\b/gi, 'anomalous')
    .replace(/\battacks?\b/gi, 'traffic spike')
    .replace(/\battackers?\b/gi, 'sources')
    .replace(/\bmalware\b/gi, 'unwanted traffic')
    .split(LABEL)
    .join('"Attack"');
}

// ---------------------------------------------------------------- 3. reviewer

interface Review {
  verdict: 'approve' | 'revise';
  score: number;
  issues: string[];
  revisedPrompt: string;
}

async function reviewPrompt(prompt: string): Promise<Review> {
  const { value } = await jsonCall<Review>({
    label: 'reviewer',
    models: [REVIEWER_MODEL, WRITER_MODEL],
    system: `You review image-generation prompts for realistic SaaS dashboard screenshots. Be strict but practical.
Check: matches the brief; on-screen strings quoted and short; layout unambiguous; Aikido UI language from the brief reproduced (dark navy sidebar with violet logo mark and NO wordmark, all nav groups with "Firewall" active, white top bar with breadcrumb "Firewall / vault-gateway", light grey content with white bordered cards, coloured status chips); org "Meridian Trust" and a generic grey "MT" avatar (no real person, no plan/upgrade badge); chart spike-then-recovery with the "Rate limiting applied" marker is clearly described; "blocked / mitigated / resolved / services recovered" reads at a glance; chart returns to the SAME baseline with ordered 14:00-15:00 ticks; no filter-tripping words (DDoS, botnet, hack; "attack" only as the quoted sidebar label "Attack"). Approve if score >= 8. If revising, return a complete improved revisedPrompt (otherwise repeat the prompt).`,
    parts: [{ text: `${SCENE_BRIEF}\n\nPROMPT UNDER REVIEW:\n${prompt}` }],
    schema: {
      type: Type.OBJECT,
      properties: {
        verdict: { type: Type.STRING, enum: ['approve', 'revise'] },
        score: { type: Type.NUMBER },
        issues: { type: Type.ARRAY, items: { type: Type.STRING } },
        revisedPrompt: { type: Type.STRING },
      },
      required: ['verdict', 'score', 'issues', 'revisedPrompt'],
    },
    validate: (v) => (v.verdict === 'approve' || v.verdict === 'revise') && typeof v.score === 'number',
  });
  return value;
}

async function reviewLoop(prompt: string, notes: string[]): Promise<string> {
  let current = prompt;
  for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++) {
    const review = await reviewPrompt(current);
    log(`review round ${round}: ${review.verdict} score=${review.score} issues=${JSON.stringify(review.issues)}`);
    notes.push(`review ${round}: ${review.verdict} ${review.score} — ${review.issues.join('; ')}`);
    if (review.verdict === 'approve' || review.score >= TARGET_SCORE) return current;
    if (review.revisedPrompt && review.revisedPrompt.length > 200) current = sanitize(review.revisedPrompt);
  }
  return current;
}

// ---------------------------------------------------------------- 4. render

async function render(prompt: string, refs: Ref[], styleRef: boolean): Promise<{ buf: Buffer; mimeType: string; model: string } | null> {
  const styleRefs = refs;
  const variants = [
    prompt,
    prompt,
    `${prompt}\nThe chart shows a brief anomalous inbound traffic spike that was automatically rate limited; the incident is resolved and every service is healthy.`,
    prompt.replace(/Traffic flood blocked/g, 'Traffic spike blocked').replace(/"Attack"/g, '"Testing"'),
  ];
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = IMAGE_MODELS[attempt < 2 ? attempt % 2 : (attempt + 1) % 2];
    const parts: Part[] = [];
    if (styleRefs.length && attempt !== 3) {
      parts.push({
        text: styleRef
          ? 'The FIRST image is the primary style reference: a real screenshot of the Aikido Security dashboard. Match its UI language exactly (sidebar, nav groups, top bar, colours, typography, cards, chips, spacing). The grey circle top-right and blank strip in the org switcher are privacy masks: draw a generic grey "MT" initials avatar and the org name "Meridian Trust". Any further image is a secondary reference. Render the new Firewall page described below.'
          : 'Style references: real screenshots of the Aikido Security product. Match their UI language (colours, typography, card style, sidebar), but render the new screen described below.',
      });
      for (const ref of styleRefs) parts.push(imgPart(ref.mimeType, ref.data));
    }
    parts.push({ text: variants[attempt] });
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          responseModalities: ['IMAGE', 'TEXT'],
          imageConfig: { aspectRatio: '16:9' },
        } as any,
      });
      const out = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (out?.inlineData?.data) {
        return { buf: Buffer.from(out.inlineData.data, 'base64'), mimeType: out.inlineData.mimeType || 'image/png', model };
      }
      log(`render attempt ${attempt + 1} on ${model}: no image (${blockInfo(response)}) ${textOf(response).slice(0, 160)}`);
    } catch (err) {
      log(`render attempt ${attempt + 1} on ${model} error: ${(err as Error).message.slice(0, 300)}`);
    }
  }
  return null;
}

// ---------------------------------------------------------------- 5. critic

interface Critique {
  realism: number;
  textQuality: number;
  brandFaithfulness: number;
  matchesReference: number;
  privacy: number;
  readsAtAGlance: number;
  overall: number;
  textErrors: string[];
  fixNotes: string;
}

async function critique(img: { buf: Buffer; mimeType: string }, r: Research): Promise<Critique> {
  const parts: Part[] = [];
  if (r.styleRef) {
    parts.push({
      text: 'PRIMARY REFERENCE: a real screenshot of the Aikido Security dashboard (grey circle top-right and blank org-switcher strip are privacy masks, ignore them):',
    });
    parts.push(imgPart(r.styleRef.mimeType, r.styleRef.data));
  }
  const webRefs = r.styleRef ? r.refs.slice(0, 1) : r.refs.slice(0, 3);
  if (webRefs.length) {
    parts.push({ text: 'Secondary web screenshots of the real Aikido Security product:' });
    for (const ref of webRefs) parts.push(imgPart(ref.mimeType, ref.data));
  }
  parts.push({ text: 'CANDIDATE render to judge:' });
  parts.push(imgPart(img.mimeType, img.buf.toString('base64')));
  parts.push({
    text: `${SCENE_BRIEF}

Score the CANDIDATE 1-10 on each axis (10 = indistinguishable from a real screenshot / flawless):
- realism: looks like a genuine product screenshot, not an illustration.
- textQuality: 10 = every word correctly spelled and crisp; deduct heavily for any garbled, misspelled or nonsense text. List every bad string in textErrors.
- brandFaithfulness: matches Aikido's real UI language (violet logo mark with no wordmark, dark navy sidebar, violet accent).
- matchesReference: how closely the layout and components match ${r.styleRef ? 'the PRIMARY REFERENCE screenshot' : 'the layout language in the brief'} (sidebar nav groups and items with "Firewall" active, white top bar with breadcrumb and icons, light grey content, white bordered cards, chip and pill styles).
- privacy: 10 if the avatar is a generic grey initials circle, the org is "Meridian Trust", and no real person's name/face or plan/upgrade badge appears; 1 otherwise.
- readsAtAGlance: a viewer instantly understands "an inbound traffic spike was automatically blocked and services recovered".
- overall: your holistic score (weight textQuality and matchesReference heavily; cap at 5 if privacy < 8).
fixNotes: concrete, actionable prompt changes to fix the problems (2-6 bullet points in one string).`,
  });
  const { value } = await jsonCall<Critique>({
    label: 'critic',
    models: [CRITIC_MODEL, CRITIC_MODEL, REVIEWER_MODEL],
    system:
      'You are an exacting visual QA critic for realistic UI screenshots. Read every word in the image carefully. Be honest; do not inflate scores.',
    parts,
    thinking: ThinkingLevel.HIGH,
    schema: {
      type: Type.OBJECT,
      properties: {
        realism: { type: Type.NUMBER },
        textQuality: { type: Type.NUMBER },
        brandFaithfulness: { type: Type.NUMBER },
        matchesReference: { type: Type.NUMBER },
        privacy: { type: Type.NUMBER },
        readsAtAGlance: { type: Type.NUMBER },
        overall: { type: Type.NUMBER },
        textErrors: { type: Type.ARRAY, items: { type: Type.STRING } },
        fixNotes: { type: Type.STRING },
      },
      required: ['realism', 'textQuality', 'brandFaithfulness', 'matchesReference', 'privacy', 'readsAtAGlance', 'overall', 'textErrors', 'fixNotes'],
    },
    validate: (v) => typeof v.overall === 'number',
  });
  return value;
}

// ---------------------------------------------------------------- 6. save

function hasBin(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function saveFinal(src: string): Promise<string> {
  const webp = path.join(OUT_DIR, 'aikido-recovery.webp');
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sharp = ((await import('sharp' as string)) as any).default;
    for (const q of [86, 78, 70, 60]) {
      await sharp(src).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: q }).toFile(webp);
      if (statSync(webp).size < 600 * 1024) break;
    }
    return webp;
  } catch {
    /* sharp not installed */
  }
  if (hasBin('cwebp')) {
    // Only downscale: never upscale a native render (cwebp -resize would).
    let width = 0;
    try {
      width = Number(/pixelWidth:\s*(\d+)/.exec(execFileSync('sips', ['-g', 'pixelWidth', src]).toString())?.[1] ?? 0);
    } catch {
      /* sips unavailable */
    }
    const resize = width > 1600 ? ['-resize', '1600', '0'] : [];
    for (const q of [90, 82, 74, 64]) {
      execFileSync('cwebp', ['-quiet', '-q', String(q), ...resize, src, '-o', webp]);
      if (statSync(webp).size < 600 * 1024) break;
    }
    return webp;
  }
  const jpg = path.join(OUT_DIR, 'aikido-recovery.jpg');
  for (const q of [85, 75, 65]) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(q), '--resampleWidth', '1600', src, '--out', jpg], { stdio: 'ignore' });
    if (statSync(jpg).size < 600 * 1024) break;
  }
  return jpg;
}

// ---------------------------------------------------------------- main

async function main() {
  mkdirSync(RENDER_DIR, { recursive: true });
  log(`work dir: ${WORK_DIR}`);

  const r = await research();
  log(`research: ${r.snippets.length} snippets, ${r.images.length} image candidates, ${r.refs.length} refs downloaded`);

  const reviewNotes: string[] = [];
  let prompt = await reviewLoop(await writePrompt(r, null, null), reviewNotes);

  type Candidate = { file: string; prompt: string; critique: Critique; model: string };
  const candidates: Candidate[] = [];
  const stamp = Date.now();

  for (let i = 1; i <= MAX_RENDERS; i++) {
    log(`render ${i}/${MAX_RENDERS} — prompt:\n${prompt}\n`);
    const img = await render(prompt, groundingRefs(r, 2), Boolean(r.styleRef));
    if (!img) {
      log(`render ${i} produced no image; rephrasing`);
      prompt = await reviewLoop(await writePrompt(r, 'The image model returned nothing; make the wording calmer and simpler.', prompt), reviewNotes);
      continue;
    }
    const ext = img.mimeType.includes('jpeg') ? 'jpg' : 'png';
    const file = path.join(RENDER_DIR, `render-${stamp}-${i}.${ext}`);
    writeFileSync(file, img.buf);
    log(`saved candidate ${file} (${Math.round(img.buf.length / 1024)} KB, ${img.model})`);

    const c = await critique(img, r);
    log(`critic ${i}: overall=${c.overall} realism=${c.realism} text=${c.textQuality} brand=${c.brandFaithfulness} matchRef=${c.matchesReference} privacy=${c.privacy} glance=${c.readsAtAGlance}`);
    log(`  text errors: ${JSON.stringify(c.textErrors)}`);
    log(`  fix notes: ${c.fixNotes}`);
    candidates.push({ file, prompt, critique: c, model: img.model });
    reviewNotes.push(`critic ${i}: ${c.overall} — ${c.fixNotes}`);

    if (c.overall >= TARGET_SCORE && c.textQuality >= 7) break;
    if (i < MAX_RENDERS) {
      const feedback = `Image critic notes on the last render:\n${c.fixNotes}\nGarbled/misspelled strings seen: ${c.textErrors.join(', ') || 'none'}`;
      prompt = await reviewLoop(await writePrompt(r, feedback, prompt), reviewNotes);
    }
  }

  if (!candidates.length) throw new Error('No render succeeded.');
  const rank = (c: Candidate) =>
    (c.critique.privacy < 8 ? -100 : 0) + c.critique.overall * 2 + c.critique.textQuality + c.critique.matchesReference;
  const best = [...candidates].sort((a, b) => rank(b) - rank(a))[0];
  log(`best: ${best.file} overall=${best.critique.overall}`);

  const out = await saveFinal(best.file);
  const size = statSync(out).size;
  log(`wrote ${out} (${Math.round(size / 1024)} KB)`);

  writeFileSync(
    path.join(OUT_DIR, 'aikido-recovery.json'),
    JSON.stringify(
      {
        prompt: best.prompt,
        scores: best.critique,
        allScores: candidates.map((c) => ({ file: path.basename(c.file), model: c.model, ...c.critique })),
        reviewNotes,
        references: groundingRefs(r, 2).map((x) => x.url),
        styleReference: r.styleRef ? `${path.relative(ROOT, STYLE_REF)} (privacy-masked copy sent)` : null,
        model: best.model,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ) + '\n',
  );
  log('wrote public/world/aikido-recovery.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
