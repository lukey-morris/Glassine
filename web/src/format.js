export const STATUS_LABEL = {
  in_stock: 'In stock', loaded: 'Loaded', exposed: 'Exposed', at_lab: 'At lab', developed: 'Developed', scanned: 'Scanned',
};
export const STATUSES = Object.keys(STATUS_LABEL);
export const TYPE_LABEL = { bw: 'B&W', colour_neg: 'Colour neg', slide: 'Slide' };
export const FORMATS = ['35mm', '120', 'sheet', 'half_frame'];
const FORMAT_LABEL = { '35mm': '35mm', '120': '120', sheet: 'Sheet', half_frame: 'Half frame' };
/** Formats of your own are stored by name. */
export const formatLabel = (f) => FORMAT_LABEL[f] || f;
export const MODE_LABEL = { manual: 'Manual', aperture: 'Aperture priority', shutter: 'Shutter priority', program: 'Program' };
export const focusLabel = (f) => (!f ? '' : f === 'inf' ? '∞' : `${f} m`);
export const PROCESSES = ['C-41', 'E-6', 'BW', 'ECN-2'];

const REGION_CURRENCY = { GB: 'GBP', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', JP: 'JPY', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK' };
export function currency() {
  const saved = localStorage.getItem('currency');
  if (saved) return saved;
  const region = (navigator.language.split('-')[1] || '').toUpperCase();
  return REGION_CURRENCY[region] || (['DE', 'FR', 'NL', 'IE', 'ES', 'IT', 'BE', 'AT', 'PT', 'FI'].includes(region) ? 'EUR' : 'USD');
}
export const money = (c) => (c == null ? '' : (c / 100).toLocaleString(undefined, { style: 'currency', currency: currency() }));
export const stockName = (r) => `${r.stock_manufacturer ?? r.manufacturer} ${r.stock_name ?? r.name}`;
export const date = (s) => (s ? String(s).slice(0, 10) : '');
export const dateTime = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '');

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-06…' → '6 Dec 2026'. */
export const day = (s) => { const [y, m, d] = date(s).split('-'); return MONTHS[m - 1] ? `${d ? `${Number(d)} ` : ''}${MONTHS[m - 1]} ${y}` : date(s); };
/** '2027-09-01' → 'Sep 2027'. */
export const month = (s) => day(date(s).slice(0, 7));
/** '6 Dec 2026, 16:22'. Without a time, just the day. */
export const when = (s) => { const t = dateTime(s).slice(11); return day(s) + (t ? `, ${t}` : ''); };
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const toCents = (v) => (v === '' || v == null ? null : Math.round(Number(v) * 100));
export const fromCents = (c) => (c == null ? '' : (c / 100).toFixed(2));

export function nowLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export const todayLocal = () => nowLocal().slice(0, 10);

export function isoLabel(roll) {
  if (!roll.shot_iso || roll.shot_iso === roll.box_iso) return `ISO ${roll.box_iso}`;
  const stops = Math.log2(roll.shot_iso / roll.box_iso);
  const s = Math.round(Math.abs(stops) * 3) / 3;
  const txt = s % 1 === 0 ? String(s) : s.toFixed(1);
  return `ISO ${roll.shot_iso} (${stops > 0 ? 'push' : 'pull'} ${txt})`;
}

/** Where a roll's negatives are filed: "Binder 3, page 14". */
export const filedAt = (r) => [r?.binder && `Binder ${String(r.binder).replace(/^binder\s+/i, '')}`, r?.binder_page && `page ${r.binder_page}`].filter(Boolean).join(', ');

/** Focal length and widest aperture, "35mm f/2", leaving out what the lens's name already says. */
export function lensSpec(l) {
  const said = [...(l?.name || '').matchAll(/(\d+(?:[.,]\d+)?)\s*mm|(?:f\/?\s*|1:)(\d+(?:[.,]\d+)?)/gi)];
  const has = (n, group) => said.some((m) => m[group] && Number(m[group].replace(',', '.')) === n);
  return [l?.focal_mm && !has(l.focal_mm, 1) && `${l.focal_mm}mm`, l?.max_aperture && !has(l.max_aperture, 2) && `f/${l.max_aperture}`].filter(Boolean).join(' ');
}

/** Values Quick Shot carried over and nobody confirmed. */
export const isAssumed = (f, k) => !!f?.assumed && f.assumed.split(',').includes(k);

/** Best guess at EXIF Make/Model from a camera's display name: "Leica M4" → Leica / M4. */
export function splitCameraName(name = '') {
  const t = name.trim().split(/\s+/).filter(Boolean);
  if (!t.length) return { make: '', model: '' };
  if (t.length === 1) return { make: t[0], model: t[0] };
  return { make: t[0], model: t.slice(1).join(' ') };
}
