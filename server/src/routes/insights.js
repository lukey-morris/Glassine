// Read-only views across the whole library: reminders, stats, film comparison and the map.
import { ROLL_SELECT } from './rolls.js';
import { getPref, getSetting, putSetting } from './settings.js';
import { cameraIdFor } from '../cameras.js';
import { today } from '../film.js';
import { badRequest, notFound } from '../util.js';

const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const FORMAT = { half_frame: 'half frame' };

/**
 * Low stock: film you use (at least one roll shot) that's down to the limit, per film and format.
 * Nothing left only counts for film used in the last year, and at least twice, so a one-off roll
 * doesn't nag forever. A limit set on the film itself always applies; 0 turns it off.
 *
 * One marked as not needed stays away for as long as it holds: film bought again and used up counts as new.
 */
export function reminders(db, day = today()) {
  const limit = getPref(db, 'low_stock_at');
  const low = db.prepare(`SELECT s.id AS stock_id, s.manufacturer || ' ' || s.name AS stock, s.low_at, r.format,
      SUM(r.status = 'in_stock') AS left, SUM(r.status != 'in_stock') AS used,
      MAX(COALESCE(r.loaded_on, r.finished_on, r.returned_on, r.scanned_on)) AS last_used
    FROM film_roll r JOIN film_stock s ON s.id = r.stock_id GROUP BY s.id, r.format
    ORDER BY left, stock COLLATE NOCASE`).all()
    .filter((g) => {
      const max = g.low_at ?? limit;
      if (max === 0 || g.left > max) return false;
      if (g.left === 0) return String(g.last_used || '') >= addDays(day, -365) && (g.low_at != null || g.used >= 2);
      return g.low_at != null || g.used > 0;
    })
    .map((g) => ({ kind: 'low', key: `low:${g.stock_id}:${g.format}:${g.left}`, stock_id: g.stock_id, stock: g.stock, format: g.format, left: g.left,
      text: `${g.left ? plural(g.left, 'roll') : 'No rolls'} of ${g.stock} left (${FORMAT[g.format] || g.format})` }));

  const days = getPref(db, 'expiry_days');
  const expiring = days === 0 ? [] : db.prepare(`SELECT s.id AS stock_id, s.manufacturer || ' ' || s.name AS stock, r.format, r.expires_on, COUNT(*) AS count
    FROM film_roll r JOIN film_stock s ON s.id = r.stock_id
    WHERE r.status = 'in_stock' AND r.expires_on BETWEEN ? AND ? GROUP BY s.id, r.format, r.expires_on ORDER BY r.expires_on`)
    .all(addDays(day, -30), addDays(day, days)) // film that expired long ago is there on purpose
    .map((g) => ({ kind: g.expires_on < day ? 'expired' : 'expiring', key: `exp:${g.stock_id}:${g.format}:${g.expires_on}:${g.expires_on < day}`, ...g,
      text: `${plural(g.count, 'roll')} of ${g.stock} ${g.expires_on < day ? 'expired' : g.count === 1 ? 'expires' : 'expire'} on ${g.expires_on}` }));
  const all = [...expiring, ...low], hidden = hiddenReminders(db);
  const still = hidden.filter((h) => all.some((r) => aboutOf(r) === h));
  if (still.length < hidden.length) putSetting(db, HIDDEN, JSON.stringify(still));
  return all.filter((r) => !still.includes(aboutOf(r)));
}
const HIDDEN = 'reminders_hidden';
/** What a reminder is about, whether it's one roll left or none, or about to expire or expired. */
const aboutOf = (r) => [r.kind === 'low' ? 'low' : 'exp', r.stock_id, r.format, ...(r.expires_on ? [r.expires_on] : [])].join(':');
export const hiddenReminders = (db) => JSON.parse(getSetting(db, HIDDEN) || '[]');

/** Every shot roll with its frames, the camera and lens each frame was really shot with, and costs. */
function shotRolls(db, where = '', params = []) {
  const rolls = db.prepare(`${ROLL_SELECT} WHERE r.status != 'in_stock' ${where}`).all(...params);
  const segs = Map.groupBy(db.prepare('SELECT * FROM roll_camera ORDER BY start_frame').all(), (s) => s.roll_id);
  const frames = Map.groupBy(db.prepare('SELECT * FROM frame ORDER BY number').all(), (f) => f.roll_id);
  const cams = new Map(db.prepare('SELECT * FROM camera').all().map((c) => [c.id, c]));
  return rolls.map((r) => {
    const s = segs.get(r.id) || [];
    const day = String(r.loaded_on || r.finished_on || r.sent_on || r.returned_on || r.scanned_on || r.purchased_on || '');
    return {
      ...r,
      stock: `${r.stock_manufacturer} ${r.stock_name}`,
      year: day.slice(0, 4) || null,
      month: Number(day.slice(5, 7)) || null,
      camera_ids: [...new Set(s.length ? s.map((x) => x.camera_id) : [r.camera_id])].filter(Boolean),
      frames: (frames.get(r.id) || []).map((f) => {
        const camera_id = cameraIdFor(r, s, f.number);
        return { ...f, camera_id, lens_id: f.lens_id || r.lens_id || cams.get(camera_id)?.default_lens_id || null };
      }),
    };
  });
}

const count = (map, key, n = 1) => { if (key != null) map.set(key, (map.get(key) || 0) + n); };
const top = (map, name, limit = 10) => [...map].map(([id, n]) => ({ id, name: name(id), count: n }))
  .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))).slice(0, limit);

/** Cost per frame over finished rolls with a price. A roll still in the camera would look far too dear. */
function cost(rolls) {
  let cents = 0, frames = 0, priced = 0;
  for (const r of rolls) {
    if (r.price_cents == null && r.dev_cost_cents == null) continue;
    const c = (r.price_cents ?? 0) + (r.dev_cost_cents ?? 0);
    cents += c;
    const n = r.frames.length || r.exposures || 0;
    if (r.status !== 'loaded' && n) { priced += c; frames += n; }
  }
  return { cost_cents: cents, cost_per_frame_cents: frames ? Math.round(priced / frames) : null };
}

const frameCount = (rolls) => rolls.reduce((n, r) => n + r.frames.length, 0);
const byMonth = (rolls) => Array.from({ length: 12 }, (_, i) => {
  const rs = rolls.filter((r) => r.month === i + 1);
  return { month: i + 1, rolls: rs.length, frames: frameCount(rs) };
});
const namesOf = (db) => {
  const names = (sql) => { const m = new Map(db.prepare(sql).all().map((x) => [x.id, x.name])); return (id) => m.get(id); };
  return { film: names("SELECT id, manufacturer || ' ' || name AS name FROM film_stock"), camera: names('SELECT id, name FROM camera'), lens: names('SELECT id, name FROM lens') };
};
function summary(rolls, name) {
  const films = new Map(), cameras = new Map(), lenses = new Map();
  for (const r of rolls) {
    count(films, r.stock_id);
    for (const c of r.camera_ids) count(cameras, c);
    for (const f of r.frames) count(lenses, f.lens_id);
  }
  return {
    totals: { rolls: rolls.length, frames: frameCount(rolls), ...cost(rolls) },
    films: top(films, name.film), cameras: top(cameras, name.camera), lenses: top(lenses, name.lens),
  };
}

/** Every year that has rolls, newest first, then all of them together (year null). For the iPhone, which shows them offline. */
export function statsByYear(db) {
  const all = shotRolls(db);
  if (!all.length) return [];
  const name = namesOf(db);
  const years = [...new Set(all.map((r) => r.year).filter(Boolean))].sort().reverse();
  return [
    ...years.map((year) => { const rolls = all.filter((r) => r.year === year); return { year, months: byMonth(rolls), ...summary(rolls, name) }; }),
    { year: null, months: null, ...summary(all, name) },
  ];
}

const sharp = (list) => list.filter((f) => f.flag !== -1);

export default async function insightRoutes(app, { db }) {
  app.get('/api/reminders', async () => reminders(db));
  app.get('/api/reminders/hidden', async () => { reminders(db); return { count: hiddenReminders(db).length }; });
  /** Mark one as not needed, or bring it back with `hidden: false`. Without a key, brings them all back. */
  app.post('/api/reminders/hide', async (req) => {
    const { key, hidden = true } = req.body || {};
    const r = key && hidden && reminders(db).find((x) => x.key === key);
    if (key && hidden && !r) throw notFound('That reminder has already gone');
    const about = r ? aboutOf(r) : key;
    const rest = key ? hiddenReminders(db).filter((h) => h !== about) : [];
    putSetting(db, HIDDEN, JSON.stringify(r ? [...rest, about] : rest));
    return { about };
  });

  /** ?year=2026 for one year (with its months), ?year=latest for the newest, or everything. */
  app.get('/api/stats', async (req) => {
    const all = shotRolls(db);
    const years = [...new Set(all.map((r) => r.year).filter(Boolean))].sort();
    const byYear = years.length ? Array.from({ length: years.at(-1) - years[0] + 1 }, (_, i) => String(Number(years[0]) + i)) // keep empty years in between
      .map((y) => { const rs = all.filter((r) => r.year === y); return { year: y, rolls: rs.length, frames: frameCount(rs), ...cost(rs) }; }) : [];
    const year = (req.query.year === 'latest' ? years.at(-1) : req.query.year) || null;
    const rolls = year ? all.filter((r) => r.year === year) : all;
    const months = year && byMonth(rolls);
    return { year, months, years: byYear, ...summary(rolls, namesOf(db)) };
  });

  /** One film, split by camera, shot ISO or lab, with sample scans for each. */
  app.get('/api/compare', async (req) => {
    const by = req.query.by || 'camera';
    if (!['camera', 'iso', 'lab'].includes(by)) throw badRequest('by must be camera, iso or lab');
    const shot = shotRolls(db);
    const stocks = [...Map.groupBy(shot.filter((r) => r.scan_count), (r) => r.stock_id)]
      .map(([id, rs]) => ({ id, name: rs[0].stock, rolls: rs.length })).sort((a, b) => b.rolls - a.rolls || a.name.localeCompare(b.name));
    const stockId = Number(req.query.stock_id) || stocks[0]?.id;
    const cams = new Map(db.prepare('SELECT id, name FROM camera').all().map((c) => [c.id, c.name]));
    // One scan per frame: the final version if there is one.
    const scan = new Map(db.prepare(`SELECT id, frame_id FROM scan_file WHERE frame_id IS NOT NULL
      ORDER BY kind = 'final', kind = 'inverted', id DESC`).all().map((s) => [s.frame_id, s.id]));
    const groups = new Map();
    for (const r of shot.filter((x) => x.stock_id === stockId)) {
      for (const f of r.frames) {
        const key = by === 'camera' ? f.camera_id : by === 'iso' ? (r.shot_iso ?? r.box_iso) : (r.lab?.trim().toLowerCase() || null);
        const label = by === 'camera' ? cams.get(key) || 'No camera' : by === 'iso' ? `ISO ${key}` : r.lab?.trim() || 'No lab';
        if (!groups.has(key)) groups.set(key, { key: String(key), label, rolls: new Set(), frames: [] });
        const g = groups.get(key);
        g.rolls.add(r.id);
        g.frames.push({ ...f, scan_id: scan.get(f.id) ?? null, roll_code: r.code, camera: cams.get(f.camera_id), shot_iso: r.shot_iso, box_iso: r.box_iso, lab: r.lab });
      }
    }
    const list = [...groups.values()].map((g) => {
      const rated = g.frames.filter((f) => f.rating > 0);
      const shown = sharp(g.frames).filter((f) => f.scan_id)
        .sort((a, b) => (b.flag || 0) - (a.flag || 0) || (b.rating || 0) - (a.rating || 0));
      return {
        key: g.key, label: g.label, rolls: g.rolls.size, frames: g.frames.length, rated: rated.length,
        picks: g.frames.filter((f) => f.flag === 1).length,
        avg_rating: rated.length ? Math.round((rated.reduce((n, f) => n + f.rating, 0) / rated.length) * 10) / 10 : null,
        scans: shown.slice(0, 40).map((f) => ({ scan_id: f.scan_id, roll_id: f.roll_id, roll_code: f.roll_code, number: f.number, rating: f.rating, flag: f.flag,
          aperture: f.aperture, shutter: f.shutter, camera: f.camera, shot_iso: f.shot_iso, box_iso: f.box_iso, lab: f.lab, notes: f.notes })),
      };
    });
    list.sort(by === 'iso' ? (a, b) => Number(a.key) - Number(b.key) : (a, b) => b.frames - a.frames);
    return { stocks, stock_id: stockId ?? null, by, groups: list };
  });

  /** Frames with coordinates, and place names that still need a point on the map. */
  app.get('/api/map', async () => {
    const rows = db.prepare(`SELECT f.id, f.roll_id, f.number, f.taken_at, f.notes, f.rating,
        CASE WHEN f.lat IS NULL AND COALESCE(f.location, '') = '' THEN r.lat ELSE f.lat END AS lat,
        CASE WHEN f.lat IS NULL AND COALESCE(f.location, '') = '' THEN r.lng ELSE f.lng END AS lng, COALESCE(NULLIF(f.location, ''), r.location) AS place,
        r.code AS roll_code, s.manufacturer || ' ' || s.name AS stock,
        (SELECT id FROM scan_file sf WHERE sf.frame_id = f.id ORDER BY sf.kind = 'final' DESC, sf.kind = 'inverted' DESC, sf.id LIMIT 1) AS scan_id
      FROM frame f JOIN film_roll r ON r.id = f.roll_id JOIN film_stock s ON s.id = r.stock_id
      ORDER BY r.code, f.number`).all();
    const placed = rows.filter((f) => f.lat != null && f.lng != null);
    const places = [...Map.groupBy(rows.filter((f) => (f.lat == null || f.lng == null) && f.place), (f) => f.place)]
      .map(([place, fs]) => ({ place, frame_ids: fs.map((f) => f.id), rolls: [...new Set(fs.map((f) => f.roll_code))] }))
      .sort((a, b) => a.place.localeCompare(b.place));
    return { frames: placed, places };
  });
}
