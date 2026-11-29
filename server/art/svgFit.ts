/**
 * F13 centres every subject on a 1024x688 canvas with empty margins. For scene
 * pieces that are positioned by their bottom edge, shrink the viewBox to the
 * drawn content so "baseY" really is where the object touches the floor.
 * F13 paths use absolute coordinates, so the bounding box of all coordinate
 * pairs is the content box.
 */
export function fitViewBox(svg: string, pad = 4): string {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const m of svg.matchAll(/\sd="([^"]*)"/g)) {
    const nums = (m[1].match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      x0 = Math.min(x0, nums[i]);
      x1 = Math.max(x1, nums[i]);
      y0 = Math.min(y0, nums[i + 1]);
      y1 = Math.max(y1, nums[i + 1]);
    }
  }
  if (!Number.isFinite(x0) || x1 - x0 < 8 || y1 - y0 < 8) return svg;
  const vx = Math.max(0, x0 - pad);
  const vy = Math.max(0, y0 - pad);
  const vw = x1 - x0 + pad * 2;
  const vh = y1 - y0 + pad * 2;
  return svg.replace(/<svg\b[^>]*>/i, (tag) =>
    tag
      .replace(/\swidth="[^"]*"/, ` width="${Math.round(vw)}"`)
      .replace(/\sheight="[^"]*"/, ` height="${Math.round(vh)}"`)
      .replace(/\sviewBox="[^"]*"/, ` viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}"`)
  );
}
