import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export interface GeneratedVisualResult {
  sourceEngine: 'f13' | 'gemini-vector';
  svgMarkup?: string;
  imageUrl?: string;
}

function sanitizeSvg(raw: string): string {
  const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
  let svg = match ? match[0] : '';
  if (!svg) return '';
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '');
  return svg;
}

async function tryF13Generation(prompt: string): Promise<GeneratedVisualResult | null> {
  const apiKey = process.env.F13_API_KEY;
  if (!apiKey) {
    return null;
  }

  const endpoint = process.env.F13_API_URL || 'https://api.f13.com/v1/generate';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        prompt: `Wacky Saturday-morning cartoon heist comic panel like Scam With Your Friends, chunky ink outlines, exaggerated goofy expressions, vibrant colors: ${prompt}`,
        format: 'svg',
        width: 640,
        height: 360,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('image/svg+xml')) {
      const svgText = sanitizeSvg(await response.text());
      return svgText ? { sourceEngine: 'f13', svgMarkup: svgText } : null;
    }

    if (contentType.includes('image/')) {
      const buf = Buffer.from(await response.arrayBuffer());
      return {
        sourceEngine: 'f13',
        imageUrl: `data:${contentType.split(';')[0]};base64,${buf.toString('base64')}`,
      };
    }

    const json = (await response.json()) as Record<string, unknown>;
    const candidateSvg =
      (typeof json.svg === 'string' && json.svg) ||
      (typeof json.markup === 'string' && json.markup) ||
      (typeof json.data === 'string' && json.data.includes('<svg') ? json.data : '');

    if (candidateSvg) {
      const cleanSvg = sanitizeSvg(candidateSvg);
      if (cleanSvg) {
        return { sourceEngine: 'f13', svgMarkup: cleanSvg };
      }
    }

    const candidateUrl =
      (typeof json.url === 'string' && json.url) ||
      (typeof json.imageUrl === 'string' && json.imageUrl) ||
      (typeof json.image_url === 'string' && json.image_url) ||
      (typeof json.image === 'string' && json.image) ||
      '';

    if (candidateUrl) {
      return {
        sourceEngine: 'f13',
        imageUrl:
          candidateUrl.startsWith('data:') || candidateUrl.startsWith('http')
            ? candidateUrl
            : `data:image/png;base64,${candidateUrl}`,
      };
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function generateCartoonSvgScene(
  prompt: string,
  title: string
): Promise<GeneratedVisualResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-neon',
    contents: `Create a wacky, colorful, chunky-inked cartoon game comic gag SVG (exact viewBox="0 0 640 360") inspired by "Scam With Your Friends" depicting:
Title: "${title}"
Action: ${prompt}

Rules:
- Return ONLY raw valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">...</svg> with zero markdown fences.
- Use bold cartoon outlines (stroke="#0F172A" stroke-width="3"), vibrant comedy palette (#161D31, #FBBF24, #F43F5E, #34D399, #FFFDF5), expressive cartoon faces/props (sweat drops, speech bubbles, flying oat-milk foam, sourdough loaf, gold bars, lasers).
- Include 1 punchy comic sound effect or speech bubble inside the panel!
- No <script>, <foreignObject>, or external URLs.`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const svg = sanitizeSvg(response.text || '');
  if (!svg) {
    throw new Error('Failed to generate cartoon scene SVG.');
  }

  return {
    sourceEngine: 'gemini-vector',
    svgMarkup: svg,
  };
}

export async function generateHeistVisual(
  prompt: string,
  title: string
): Promise<GeneratedVisualResult> {
  const f13Result = await tryF13Generation(prompt);
  if (f13Result) {
    return f13Result;
  }
  return generateCartoonSvgScene(prompt, title);
}
