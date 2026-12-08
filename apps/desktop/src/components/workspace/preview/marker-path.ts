/**
 * A highlighted line drawn as a highlighter leaves it on paper, rather than
 * as a box: the chisel tip's slanted ends, top and bottom edges that wander
 * a little, and the ink a touch above and below the letters. The same
 * highlight always gets the same shape (its wobble comes from its key).
 */

/** A small, repeatable random stream from a string. */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

/**
 * SVG path data for a line's band. `rect` is [x1, y1, x2, y2] in PDF points
 * (origin bottom left); the path is in the page's points, top down.
 */
export function markerPath(
  rect: [number, number, number, number],
  pageHeight: number,
  seed: string,
): string {
  const x1 = Math.min(rect[0], rect[2]);
  const x2 = Math.max(rect[0], rect[2]);
  const top = pageHeight - Math.max(rect[1], rect[3]);
  const bottom = pageHeight - Math.min(rect[1], rect[3]);
  const h = Math.max(1, bottom - top);
  const rand = seeded(seed);
  // A little past the letters: more below (the stroke sits on the line).
  const t = top - h * 0.08;
  const b = bottom + h * 0.12;
  // The chisel's slant at each end, and how far the ink runs past them.
  const slant = h * 0.22;
  const over = h * 0.1;
  const left = x1 - over;
  const right = x2 + over;
  const wobble = h * 0.045;
  const steps = Math.max(2, Math.round((right - left) / (h * 1.6)));
  const f = (n: number) => Math.round(n * 100) / 100;
  const edge = (y: number, from: number, to: number) => {
    const pts: string[] = [];
    for (let i = 1; i < steps; i++) {
      const x = from + ((to - from) * i) / steps;
      pts.push(`${f(x)} ${f(y + (rand() * 2 - 1) * wobble)}`);
    }
    return pts;
  };
  const topEdge = edge(t, left + slant, right + slant);
  const bottomEdge = edge(b, right - slant, left - slant);
  return [
    `M${f(left - slant)} ${f(b)}`,
    `L${f(left + slant)} ${f(t)}`,
    ...topEdge.map((p) => `L${p}`),
    `L${f(right + slant)} ${f(t + (rand() - 0.5) * wobble)}`,
    `L${f(right - slant)} ${f(b)}`,
    ...bottomEdge.map((p) => `L${p}`),
    "Z",
  ].join(" ");
}
