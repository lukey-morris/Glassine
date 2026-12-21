import { Qr, rollLink } from './qr.jsx';
import { stockName, isoLabel, date, filedAt } from './format.js';

// Label sheets, in millimetres: page, label size, first label's corner, distance between labels.
export const TEMPLATES = {
  L7160: { name: 'A4, 21 labels, 63.5 × 38.1 mm (Avery L7160)', page: [210, 297], label: [63.5, 38.1], grid: [3, 7], origin: [7.21, 15.15], pitch: [66.04, 38.1] },
  L7651: { name: 'A4, 65 small labels, 38.1 × 21.2 mm (Avery L7651)', page: [210, 297], label: [38.1, 21.2], grid: [5, 13], origin: [4.75, 10.7], pitch: [40.6, 21.2], small: true },
  5160: { name: 'US Letter, 30 labels, 2⅝ × 1 in (Avery 5160)', page: [215.9, 279.4], label: [66.675, 25.4], grid: [3, 10], origin: [4.76, 12.7], pitch: [69.85, 25.4], small: true },
};
export const perSheet = (t) => t.grid[0] * t.grid[1];

/** Labels laid out on as many sheets as needed, starting at label number `start` (part-used sheets). */
export function LabelSheets({ template: t, rolls, start = 1, outline }) {
  const slots = [...Array(start - 1).fill(null), ...rolls];
  const n = perSheet(t);
  const sheets = Array.from({ length: Math.max(1, Math.ceil(slots.length / n)) }, (_, i) => slots.slice(i * n, (i + 1) * n));
  return sheets.map((s, i) => (
    <div key={i} className="label-sheet" style={{ width: `${t.page[0]}mm`, height: `${t.page[1]}mm` }}>
      {s.map((r, j) => r && (
        <div key={j} className={`label ${t.small ? 'small-label' : ''} ${outline ? 'outline' : ''}`} style={{
          width: `${t.label[0]}mm`, height: `${t.label[1]}mm`,
          left: `${t.origin[0] + (j % t.grid[0]) * t.pitch[0]}mm`, top: `${t.origin[1] + Math.floor(j / t.grid[0]) * t.pitch[1]}mm`,
        }}><Label roll={r} t={t} /></div>
      ))}
    </div>
  ));
}

function Label({ roll, t }) {
  const qr = Math.min(t.label[1] - 4, t.label[0] * 0.44);
  return (
    <>
      <Qr text={rollLink(roll.code)} style={{ width: `${qr}mm`, height: `${qr}mm`, flex: 'none' }} />
      <div className="label-text">
        <strong>{roll.code}</strong>
        <div>{stockName(roll)}</div>
        <div>{isoLabel(roll)}</div>
        {!t.small && <div>{roll.camera_names || roll.camera_name}</div>}
        {!t.small && <div>{date(roll.loaded_on)}{roll.location ? ` · ${roll.location}` : ''}</div>}
        {filedAt(roll) && <div>{filedAt(roll)}</div>}
      </div>
    </>
  );
}
