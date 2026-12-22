// Reads what a folder's name says about the roll in it, e.g.
// "25 - Sunny16 Lab PH - Leica M4 - Agfa 200" → lab, camera and film.
const plain = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Words, with letters and numbers apart: "HP5+" → hp 5, "M4-P" → m 4 p. */
const words = (s) => plain(s).replace(/(\p{L})(?=\d)|(\d)(?=\p{L})/gu, '$1$2 ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const squash = (s) => words(s).join('');
const FORMATS = [[/\b(120|220|medium format)\b/i, '120'], [/\bhalf[ -]?frame\b/i, 'half_frame'], [/\b(35 ?mm|135)\b/i, '35mm']];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const ISO = [25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 3200, 6400];

/** Do all these words appear in the label? Letters may be shortened ("Agfa" for AgfaPhoto), numbers may not. */
const covers = (have, want) => want.every((w) => have.some((h) => (/^\d/.test(w) || w.length < 3 ? h === w : h.startsWith(w))));

/** The rows whose label has every word of the text. The closest label comes first. */
function find(text, rows, labelOf) {
  const want = words(text);
  if (!want.length) return [];
  const all = squash(text);
  return rows.map((row) => {
    const have = words(labelOf(row));
    const exact = have.join('') === all || (row.name && squash(row.name) === all);
    if (!exact && !covers(have, want)) return null;
    return { row, exact, extra: have.length - want.length };
  }).filter(Boolean).sort((a, b) => b.exact - a.exact || (b.row.rolls > 0) - (a.row.rolls > 0) || a.extra - b.extra);
}

function readDate(text) {
  const t = text.trim();
  let m = t.match(/^(19|20)(\d\d)[-._ ]?(\d\d)[-._ ]?(\d\d)$/);
  if (m && +m[3] >= 1 && +m[3] <= 12 && +m[4] >= 1 && +m[4] <= 31) return { date: `${m[1]}${m[2]}-${m[3]}-${m[4]}`, year: m[1] + m[2] };
  m = t.match(/^((?:19|20)\d\d)$/);
  if (m) return { year: m[1] };
  m = t.match(/^((?:19|20)\d\d)[-._ ](\d\d)$/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return { date: `${m[1]}-${m[2]}-01`, year: m[1] };
  m = t.match(/^([a-z]{3,9})\.? ((?:19|20)\d\d)$/i);
  const month = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1 : 0;
  return month ? { date: `${m[2]}-${String(month).padStart(2, '0')}-01`, year: m[2] } : null;
}

const looksLikeFilm = (s) => /\p{L}/u.test(s) && words(s).some((w) => ISO.includes(Number(w))) && !/\d\s*mm\b/i.test(s);

/**
 * `known`: { stocks, cameras, labs, rolls } from the library.
 * Returns ids where the library has a match, and the text where it doesn't:
 * { stock_id, stock_sure, stock_text, camera_id, camera_text, lab, loaded_on, year, format, roll_id }.
 */
export function readFolderName(name, { stocks = [], cameras = [], labs = [], rolls = [] }) {
  const out = {};
  const code = rolls.find((r) => r.code && new RegExp(`(^|[^\\d])${r.code.replace(/[^\w]/g, '\\$&')}([^\\d]|$)`).test(name));
  let rest = name;
  if (code) { out.roll_id = code.id; rest = rest.replace(code.code, ' - '); }
  rest = rest.replace(/^((?:19|20)\d\d[-.]\d\d(?:[-.]\d\d)?)[ _]+/, '$1 - ');
  let parts = rest.split(/\s+[-–—|]+\s+|[_,;]+|\s[-–—]|[-–—]\s/).map((s) => s.trim()).filter(Boolean);
  // The number in front is the person's own count: "25 - …" or "25. …".
  if (parts.length > 1 && /^#?\d{1,4}\.?$/.test(parts[0]) && !/^(19|20)\d\d$/.test(parts[0])) parts.shift();
  const film = (s) => s.manufacturer + ' ' + s.name;

  for (const [re, f] of FORMATS) if (re.test(rest)) { out.format = f; break; }
  parts = parts.filter((p) => {
    const d = readDate(p);
    if (d) { if (d.date) out.loaded_on = d.date; out.year = d.year; }
    return !d && !FORMATS.some(([re]) => p.replace(re, '').trim() === '');
  });

  if (out.format) parts = parts.map((p) => p.replace(FORMATS.find((x) => x[1] === out.format)[0], '').trim()).filter(Boolean);

  // A lab says so, or has been used before.
  const known = (p) => labs.find((l) => squash(l) === squash(p));
  const takeLab = (p) => { out.lab = known(p) || p; };
  let i = parts.findIndex((p) => known(p));
  if (i < 0) i = parts.findIndex((p) => /\blabs?\b/i.test(p));
  if (i >= 0) takeLab(parts.splice(i, 1)[0]);

  const label = (c) => [c.name, c.make, c.model].filter(Boolean).join(' ');
  i = parts.findIndex((p) => /\p{L}/u.test(p) && find(p, cameras, label)[0]);
  if (i >= 0) {
    const hits = find(parts[i], cameras, label);
    // "Leica" alone, with two Leicas in the list, says nothing.
    if (hits.length === 1 || hits[0].exact) { out.camera_id = hits[0].row.id; parts.splice(i, 1); }
  }

  const hits = parts.map((p) => (/\p{L}/u.test(p) ? find(p, stocks, film) : []));
  i = hits.findIndex((h) => h.length && (h[0].exact || h.length < 8 || !h[0].extra));
  if (i >= 0) {
    out.stock_id = hits[i][0].row.id;
    out.stock_sure = hits[i].length === 1 || hits[i][0].exact;
    out.stock_text = parts[i];
    parts.splice(i, 1);
  } else {
    i = parts.findIndex(looksLikeFilm);
    if (i >= 0) out.stock_text = parts.splice(i, 1)[0];
  }

  // What's left, in the order people write it: the lab, then the camera (which has a model number).
  if (!out.camera_id) {
    i = parts.findIndex((p) => /\p{L}.*\d/u.test(p) && words(p).length <= 5 && !/\d\s*mm\b/i.test(p));
    if (i >= 0) out.camera_text = parts.splice(i, 1)[0];
  }
  if (!out.lab && parts.length && /\p{L}{3}/u.test(parts[0]) && !find(parts[0], cameras, label).length && !/\d\s*mm\b/i.test(parts[0]) && (out.stock_id || out.stock_text || out.camera_id)) takeLab(parts.shift());
  return out;
}
