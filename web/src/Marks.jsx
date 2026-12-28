// Pictures with the grease pencil marks drawn on them with a tablet. How a mark is stored: server/src/sync/marks.js.
import { useState } from 'react';
import { moveMarks } from '../../server/src/develop.js';

const COLOURS = { red: '#d6241f', white: '#fff', yellow: '#ffd23e' };

/** A frame's marks, where they belong on its scan as edited. They're kept as text in the library, for the scan as it was. */
export const marksOf = (frame, scan) => {
  const marks = frame?.marks ? JSON.parse(frame.marks) : [];
  return scan?.edit ? moveMarks(marks, scan.edit).map((m) => ({ ...m, cut: true })) : marks;
};

/** A line that gets thicker and thinner, as a few paths that each have one thickness. */
function pen(m) {
  const at = ([x, y]) => `${x} ${y}`;
  const step = (q) => Math.max(1, Math.round(q[2] * 8)) / 8;
  if (m.p.length === 1) return [{ d: `M${at(m.p[0])}h0`, w: m.w * step(m.p[0]) }];
  const out = [];
  for (let i = 1; i < m.p.length; i++) {
    const w = m.w * step(m.p[i]);
    const last = out.at(-1);
    if (last?.w === w) last.d += `L${at(m.p[i])}`;
    else out.push({ d: `M${at(m.p[i - 1])}L${at(m.p[i])}`, w });
  }
  return out;
}
const crop = ({ w, p: [[a, b], [c, d]] }) => [{ d: `M${a} ${b}H${c}V${d}H${a}Z`, w }];

/** On white paper, white and yellow need a dark edge to be seen. */
function Mark({ m, paper }) {
  const paths = m.t === 'crop' ? crop(m) : pen(m);
  const edge = paper && m.c !== 'red' ? 0.004 : 0;
  return (
    <>
      {edge > 0 && paths.map((p, i) => <path key={i} d={p.d} stroke="#333" strokeWidth={p.w + edge} />)}
      {paths.map((p, i) => <path key={i} d={p.d} stroke={COLOURS[m.c]} strokeWidth={p.w} />)}
    </>
  );
}

/** An image shown whole in its box, with its marks lined up on it. What it's in needs position: relative. */
export function MarkedImage({ marks = [], paper = false, ...img }) {
  const [ratio, setRatio] = useState(null); // height for a width of 1
  const seen = (e) => { if (e?.naturalWidth) setRatio(e.naturalHeight / e.naturalWidth); };
  return (
    <>
      <img {...img} ref={marks.length ? (e) => { if (e?.complete) seen(e); } : undefined} onLoad={(e) => seen(e.currentTarget)} />
      {marks.length > 0 && ratio && (
        <svg className="marks" viewBox={`0 0 1 ${ratio}`} role="img" aria-label="Marked on a tablet" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* On an edited scan, what was drawn on a part that's now cropped away goes with it. */}
          <svg width="1" height={ratio} overflow={marks[0].cut ? 'hidden' : 'visible'}>{marks.map((m, i) => <Mark key={i} m={m} paper={paper} />)}</svg>
        </svg>
      )}
    </>
  );
}
