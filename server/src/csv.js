// The shot log as a spreadsheet: one line for every exposure. The iPhone app writes the same columns
// (ios/Core/Sources/GlassineCore/Csv.swift), apart from the ones only the computer knows.
import { cameraSegments, cameraIdFor } from './cameras.js';
import { attachExposures } from './routes/frames.js';

const TYPE = { bw: 'Black and white', colour_neg: 'Colour negative', slide: 'Slide' };
const FORMAT = { sheet: 'Sheet', half_frame: 'Half frame' };
const MODE = { manual: 'Manual', program: 'Program', aperture: 'Aperture priority', shutter: 'Shutter priority' };
const FLAG = { 1: 'Pick', [-1]: 'Reject' };
const FIELD = { lens_id: 'lens', aperture: 'aperture', shutter: 'shutter' };

export const COLUMNS = ['Roll', 'Film', 'Film type', 'Process', 'Box ISO', 'Shot at ISO', 'Format', 'Camera', 'Lens', 'Frame', 'Exposure', 'Taken',
  'Aperture', 'Shutter', 'Exposure compensation', 'Exposure mode', 'Focus distance (m)', 'Filter', 'Place', 'Latitude', 'Longitude', 'Notes', 'Carried over',
  'Loaded', 'Finished', 'Lab', 'Sent to lab', 'Developed', 'Scanned', 'Rating', 'Flag', 'Scans', 'Camera serial', 'Lens serial'];

/** With its unit, because a spreadsheet reads a bare 1/8 as the first of August. */
const shutter = (s) => { const v = String(s ?? '').trim().replace(/\s*[″"s]$/i, ''); return /^[\d./]+$/.test(v) ? `${v} s` : v; };
const time = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '');
const day = (s) => (s ? String(s).slice(0, 10) : '');
/** Words someone typed. A spreadsheet would run a note that starts like a formula, such as "-1 stop". */
const words = (s) => (/^[=+\-@\t\r]/.test(s ?? '') ? `'${s}` : s);
const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replaceAll('"', '""')}"` : s; };

/** `rolls` as ROLL_SELECT gives them. A roll without frames still gets a line. */
export function shotLog(db, rolls) {
  const cameras = new Map(db.prepare('SELECT * FROM camera').all().map((c) => [c.id, c]));
  const lenses = new Map(db.prepare('SELECT id, name, serial FROM lens').all().map((l) => [l.id, l]));
  const scans = Map.groupBy(db.prepare('SELECT frame_id, path FROM scan_file WHERE frame_id IS NOT NULL ORDER BY path').all(), (s) => s.frame_id);
  const lines = [COLUMNS];
  for (const r of rolls) {
    const segments = cameraSegments(db, r.id);
    const frames = attachExposures(db, r.id, db.prepare('SELECT * FROM frame WHERE roll_id = ? ORDER BY number').all(r.id));
    const line = (f, e, n) => {
      const camera = cameras.get(cameraIdFor(r, segments, f?.number));
      // Frames without a lens of their own were shot with the roll's, or the camera's usual one.
      const lens = lenses.get(e?.lens_id || f?.lens_id || r.lens_id || camera?.default_lens_id);
      const first = n === 1;
      return [r.code, words(`${r.stock_manufacturer} ${r.stock_name}`), TYPE[r.stock_type], r.stock_process, r.box_iso, r.shot_iso ?? r.box_iso, words(FORMAT[r.format] ?? r.format),
        words(camera?.name), words(lens?.name), f?.number, f && n, time(e?.taken_at || f?.taken_at), e?.aperture, shutter(e?.shutter), e?.exposure_comp, MODE[e?.exposure_mode], e?.focus === 'inf' ? '∞' : e?.focus,
        words(e?.filter), words(f?.location || r.location), e?.lat ?? f?.lat, e?.lng ?? f?.lng, words(e?.notes), first && f?.assumed ? f.assumed.split(',').map((k) => FIELD[k] ?? k).join(', ') : '',
        day(r.loaded_on), day(r.finished_on), r.lab === 'home' ? 'Home' : words(r.lab), day(r.sent_on), day(r.returned_on), day(r.scanned_on),
        first ? f?.rating : '', first ? FLAG[f?.flag] : '', first && f ? (scans.get(f.id) || []).map((s) => s.path.split('/').pop()).join('; ') : '', words(camera?.serial), words(lens?.serial)];
    };
    if (!frames.length) lines.push(line(null, null, 1));
    for (const f of frames) [f, ...(f.exposures || [])].forEach((e, i) => lines.push(line(f, e, i + 1)));
  }
  // The mark at the start tells Excel the file is UTF-8, so names with accents survive.
  return '\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
