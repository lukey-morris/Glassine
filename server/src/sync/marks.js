// Grease pencil marks on a frame. A mark is { c, t, w, p }:
//   c  colour: red, white or yellow
//   t  'pen', or 'crop' for a box between two opposite corners
//   w  thickness
//   p  points [x, y, pressure]. A line is w × pressure thick at each point.
// x, y and w are fractions of the picture's width (y too, so a mark keeps its shape at any size).
// A mark can run past the edges of its frame, as it would on paper.
const COLOURS = ['red', 'white', 'yellow'];
const MAX_POINTS = 100000;
const number = (v, min, max) => (Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 1e4) / 1e4 : NaN);

/** The marks with only what's known, rounded. null if any of it can't be read. */
export function cleanMarks(marks) {
  if (!Array.isArray(marks)) return null;
  let points = 0;
  const out = [];
  for (const m of marks) {
    if (!COLOURS.includes(m?.c) || !['pen', 'crop'].includes(m.t) || !Array.isArray(m.p) || !m.p.length) return null;
    if (m.t === 'crop' && m.p.length !== 2) return null;
    if ((points += m.p.length) > MAX_POINTS) return null;
    const w = number(m.w, 0.0001, 1);
    const p = m.p.map((q) => (Array.isArray(q) ? [number(q[0], -50, 50), number(q[1], -50, 50), number(q[2] ?? 1, 0, 1)] : [NaN]));
    if (Number.isNaN(w) || p.flat().some(Number.isNaN)) return null;
    out.push({ c: m.c, t: m.t, w, p });
  }
  return out;
}
