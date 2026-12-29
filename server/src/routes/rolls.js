import { findPoint } from '../places.js';
import { pick, updateRow, notFound, badRequest, HttpError } from '../util.js';
import { STATUSES, STATUS_DATE_FIELD, nextStatuses, expiredSuggestion, expiryState, nextRollCode, nowLocal, today } from '../film.js';
import { withEdit } from './edits.js';
import { attachExposures } from './frames.js';
import { cameraSegments, isFull, settleBack } from '../cameras.js';
import { ratingKey } from '../tags.js';
import { withRecipe } from './recipes.js';
import { checkFormat } from './formats.js';
import { shotLog } from '../csv.js';
import { normaliseBarcode, rememberBarcode } from './barcodes.js';

export const ROLL_SELECT = `
  SELECT r.*,
    s.manufacturer AS stock_manufacturer, s.name AS stock_name, s.box_iso, s.type AS stock_type, s.process AS stock_process,
    c.name AS camera_name,
    (SELECT name FROM lens WHERE id = r.lens_id) AS lens_name,
    (SELECT COUNT(*) FROM frame f WHERE f.roll_id = r.id) AS frame_count,
    (SELECT COUNT(*) FROM scan_file sf WHERE sf.roll_id = r.id) AS scan_count,
    (SELECT sf.id FROM scan_file sf LEFT JOIN frame f ON f.id = sf.frame_id WHERE sf.roll_id = r.id
      ORDER BY sf.kind = 'final' DESC, COALESCE(f.flag, 0) DESC, COALESCE(f.rating, 0) DESC, f.number, sf.id LIMIT 1) AS cover_scan_id,
    (SELECT group_concat(name, ' → ') FROM (SELECT c2.name FROM roll_camera rc JOIN camera c2 ON c2.id = rc.camera_id
      WHERE rc.roll_id = r.id ORDER BY rc.start_frame)) AS camera_names
  FROM film_roll r
  JOIN film_stock s ON s.id = r.stock_id
  LEFT JOIN camera c ON c.id = r.camera_id`;

const ROLL_FIELDS = ['code', 'stock_id', 'format', 'exposures', 'purchased_on', 'supplier', 'price_cents',
  'expires_on', 'storage', 'status', 'camera_id', 'loaded_on', 'shot_iso', 'finished_on', 'lab', 'dev_notes',
  'dev_cost_cents', 'sent_on', 'returned_on', 'scanned_on', 'scan_setup', 'scan_recipe_id', 'folder', 'notes',
  'lens_id', 'location', 'lat', 'lng', 'scanned_by', 'log_mode', 'binder', 'binder_page', 'binder_note'];

export function decorate(roll) {
  if (!roll) return roll;
  const cost = (roll.price_cents ?? 0) + (roll.dev_cost_cents ?? 0);
  const hasCost = roll.price_cents != null || roll.dev_cost_cents != null;
  // Per-frame cost only once the roll has been shot (frames logged, else its exposure count).
  const frames = roll.status === 'in_stock' ? null : roll.frame_count || roll.exposures || null;
  return {
    ...roll,
    expiry_state: roll.status === 'in_stock' || roll.status === 'loaded' ? expiryState(roll.expires_on) : null,
    next_statuses: nextStatuses(roll.status),
    cost_cents: hasCost ? cost : null,
    cost_per_frame_cents: hasCost && frames ? Math.round(cost / frames) : null,
  };
}

export function getRoll(db, id) {
  return decorate(db.prepare(`${ROLL_SELECT} WHERE r.id = ?`).get(id));
}

export function logEvent(db, rollId, from, to, note = null) {
  db.prepare('INSERT INTO roll_event (roll_id, from_status, to_status, at, note) VALUES (?, ?, ?, ?, ?)')
    .run(rollId, from, to, nowLocal().replace('T', ' '), note);
}

export default async function rollRoutes(app, { db }) {
  app.get('/api/inventory', async () => {
    const groups = db.prepare(`
      SELECT s.id AS stock_id, s.manufacturer, s.name, s.box_iso, s.type, r.format, COUNT(*) AS count,
        MIN(r.expires_on) AS soonest_expiry
      FROM film_roll r JOIN film_stock s ON s.id = r.stock_id
      WHERE r.status = 'in_stock'
      GROUP BY s.id, r.format
      ORDER BY s.manufacturer COLLATE NOCASE, s.name COLLATE NOCASE, r.format`).all()
      .map((g) => ({ ...g, expiry_state: expiryState(g.soonest_expiry) }));
    const rolls = db.prepare(`${ROLL_SELECT} WHERE r.status = 'in_stock'
      ORDER BY r.expires_on IS NULL, r.expires_on, r.id`).all().map(decorate);
    const totals = db.prepare(`SELECT COUNT(*) AS rolls, SUM(price_cents) AS value_cents
      FROM film_roll WHERE status = 'in_stock'`).get();
    return { groups, rolls, totals };
  });

  app.post('/api/rolls/purchase', async (req, reply) => {
    const b = req.body || {};
    const qty = Number(b.qty ?? b.quantity ?? 1);
    if (!b.stock_id) throw badRequest('stock_id is required');
    if (!b.format) throw badRequest('format is required');
    checkFormat(db, b.format);
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw badRequest('qty must be 1..500');
    if (!db.prepare('SELECT 1 FROM film_stock WHERE id = ?').get(b.stock_id)) throw badRequest('unknown stock');
    // From a scanned box: its barcode and how many rolls one box holds.
    const barcode = b.barcode ? normaliseBarcode(b.barcode) : null;
    if (b.barcode && !barcode) throw badRequest('invalid barcode');
    const pack = Number(b.pack ?? 1);
    if (barcode && (!Number.isInteger(pack) || pack < 1 || pack > 500)) throw badRequest('pack must be 1..500');
    const unit = b.unit_price_cents ?? b.price_cents ?? null;
    const ins = db.prepare(`INSERT INTO film_roll
      (stock_id, format, exposures, purchased_on, supplier, price_cents, expires_on, storage, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const ids = db.transaction(() => {
      const out = [];
      for (let i = 0; i < qty; i++) {
        const id = ins.run(b.stock_id, b.format, b.exposures ?? null, b.purchased_on || today(), b.supplier || null,
          unit, b.expires_on || null, b.storage || null, b.notes || null).lastInsertRowid;
        logEvent(db, id, null, 'in_stock', 'purchased');
        out.push(id);
      }
      if (barcode) rememberBarcode(db, barcode, { stock_id: b.stock_id, format: b.format, exposures: b.exposures, pack });
      return out;
    })();
    reply.code(201);
    return ids.map((id) => getRoll(db, id));
  });

  /** The rolls that match the Rolls page's filters. */
  function findRolls(q) {
    const where = [];
    const p = {};
    if (q.status) { where.push(`r.status IN (${q.status.split(',').map((s, i) => { p['st' + i] = s; return '@st' + i; }).join(',')})`); }
    if (q.stock) { where.push('r.stock_id = @stock'); p.stock = q.stock; }
    if (q.camera) { where.push('(r.camera_id = @camera OR EXISTS (SELECT 1 FROM roll_camera rc WHERE rc.roll_id = r.id AND rc.camera_id = @camera))'); p.camera = q.camera; }
    if (q.type) { where.push('s.type = @type'); p.type = q.type; }
    if (q.code) { where.push('r.code = @code'); p.code = q.code; }
    if (q.format) { where.push('r.format = @format'); p.format = q.format; }
    if (q.year) { where.push("strftime('%Y', COALESCE(r.loaded_on, r.purchased_on)) = @year"); p.year = String(q.year); }
    const sql = `${ROLL_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY (r.code IS NULL), r.code DESC, r.id DESC`;
    return db.prepare(sql).all(p).map(decorate);
  }

  app.get('/api/rolls', async (req) => findRolls(req.query || {}));

  // The shot log as a file: one roll with `id`, or whatever the Rolls page is showing.
  app.get('/api/export/shots.csv', async (req, reply) => {
    const { id, ...q } = req.query || {};
    const one = id && getRoll(db, id);
    if (id && !one) throw notFound('Roll not found');
    const rolls = one ? [one] : findRolls(q).filter((r) => q.status || r.status !== 'in_stock').reverse();
    const name = `Glassine ${one ? one.code || 'roll' : 'shot log'} ${today()}`.replace(/[^\w .-]+/g, '-');
    reply.type('text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}.csv"`);
    return shotLog(db, rolls);
  });

  app.get('/api/rolls/years', async () =>
    db.prepare(`SELECT DISTINCT strftime('%Y', COALESCE(loaded_on, purchased_on)) AS y FROM film_roll
      WHERE y IS NOT NULL ORDER BY y DESC`).pluck().all());

  app.get('/api/rolls/:id', async (req) => {
    const roll = getRoll(db, req.params.id);
    if (!roll) throw notFound('Roll not found');
    const frames = db.prepare(`SELECT f.*, l.name AS lens_name FROM frame f LEFT JOIN lens l ON l.id = f.lens_id
      WHERE f.roll_id = ? ORDER BY f.number`).all(roll.id);
    attachExposures(db, roll.id, frames);
    const scans = db.prepare(`SELECT id, frame_id, path, kind, exif_written_at, rating_written, original_name, original_exif IS NOT NULL AS has_original_exif,
        (SELECT edit FROM scan_edit WHERE scan_id = scan_file.id) AS edit
      FROM scan_file WHERE roll_id = ? ORDER BY path`).all(roll.id).map(withEdit);
    // Stars and flags given since they were last written to the file.
    const rated = new Map(frames.map((f) => [f.id, ratingKey(f)]));
    for (const s of scans) { const k = rated.get(s.frame_id) ?? null; s.rating_pending = k !== null && k !== s.rating_written; }
    const events = db.prepare('SELECT * FROM roll_event WHERE roll_id = ? ORDER BY at, id').all(roll.id);
    const camera = roll.camera_id ? db.prepare('SELECT * FROM camera WHERE id = ?').get(roll.camera_id) : null;
    // New frames start from the usual lens, unless it's archived.
    if (camera?.default_lens_id && db.prepare('SELECT archived FROM lens WHERE id = ?').pluck().get(camera.default_lens_id)) camera.default_lens_id = null;
    return { ...roll, camera, cameras: cameraSegments(db, roll.id), frames, scans, events };
  });

  app.patch('/api/rolls/:id', async (req) => {
    const before = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!before) throw notFound('Roll not found');
    const fields = withRecipe(db, before, pick(req.body, ROLL_FIELDS));
    if (fields.format && fields.format !== before.format) checkFormat(db, fields.format);
    // The point belongs to the place, so a new place typed without one is looked up, or clears it.
    if ('location' in fields && fields.lat == null && fields.location !== before.location) {
      const at = findPoint(db, fields.location);
      fields.lat = at?.lat ?? null; fields.lng = at?.lng ?? null;
    }
    if (fields.status && !STATUSES.includes(fields.status)) throw badRequest('invalid status');
    try {
      db.transaction(() => {
        updateRow(db, 'film_roll', before.id, fields);
        if ('loaded_on' in fields) db.prepare('UPDATE roll_camera SET loaded_on = ? WHERE roll_id = ? AND start_frame = 1').run(fields.loaded_on, before.id);
        // On a roll that moved between cameras, film_roll.camera_id mirrors the last one.
        if (fields.camera_id && fields.camera_id !== before.camera_id) {
          db.prepare(`UPDATE roll_camera SET camera_id = ? WHERE id =
            (SELECT id FROM roll_camera WHERE roll_id = ? ORDER BY start_frame DESC LIMIT 1)`).run(fields.camera_id, before.id);
        }
        if ('status' in fields || 'camera_id' in fields) settleBack(db, before.id);
        if (fields.status && fields.status !== before.status) {
          logEvent(db, before.id, before.status, fields.status, req.body.note || 'manual correction');
        }
      })();
    } catch (e) {
      if (/UNIQUE.*film_roll\.code/.test(e.message)) throw new HttpError(409, 'Another roll already has that code');
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw new HttpError(409, e.message);
      throw e;
    }
    return getRoll(db, before.id);
  });

  // Correct when something in a roll's history happened.
  app.patch('/api/rolls/:id/events/:event', async (req) => {
    const at = String(req.body?.at ?? '');
    if (!/^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d)?)?$/.test(at) || Number.isNaN(Date.parse(at))) throw badRequest('Enter a date');
    const n = db.prepare('UPDATE roll_event SET at = ? WHERE id = ? AND roll_id = ?').run(at.replace('T', ' '), req.params.event, req.params.id).changes;
    if (!n) throw notFound('Not in this roll\'s history');
    return getRoll(db, req.params.id);
  });

  app.delete('/api/rolls/:id', async (req, reply) => {
    const n = db.prepare('DELETE FROM film_roll WHERE id = ?').run(req.params.id).changes;
    if (!n) throw notFound('Roll not found');
    reply.code(204);
  });

  // Check what loading would do (expired-film prompt) without changing anything.
  app.get('/api/rolls/:id/load-check', async (req) => {
    const roll = getRoll(db, req.params.id);
    if (!roll) throw notFound('Roll not found');
    const expired = expiredSuggestion(roll.expires_on, roll.box_iso);
    return { box_iso: roll.box_iso, expires_on: roll.expires_on, expired, suggested_iso: expired?.suggested_iso ?? roll.box_iso };
  });

  app.post('/api/rolls/:id/load', async (req) => {
    const b = req.body || {};
    const roll = db.prepare('SELECT r.*, s.box_iso FROM film_roll r JOIN film_stock s ON s.id = r.stock_id WHERE r.id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    if (roll.status !== 'in_stock') throw new HttpError(409, `Roll is ${roll.status}, not in stock`);
    const camera = db.prepare('SELECT * FROM camera WHERE id = ?').get(b.camera_id);
    if (!camera) throw badRequest('unknown camera');
    if (camera.archived) throw new HttpError(409, `${camera.name} is archived`);
    const full = isFull(db, camera);
    if (full && !b.force) throw new HttpError(409, full);
    const loadedOn = b.date || nowLocal();
    const year = String(loadedOn).slice(0, 4);
    db.transaction(() => {
      const code = roll.code || nextRollCode(db, year);
      db.prepare(`UPDATE film_roll SET status = 'loaded', camera_id = ?, loaded_on = ?, shot_iso = ?, code = ?, log_mode = ? WHERE id = ?`)
        .run(camera.id, loadedOn, b.shot_iso ?? roll.box_iso, code, camera.log_mode, roll.id);
      settleBack(db, roll.id, b.back);
      logEvent(db, roll.id, roll.status, 'loaded', b.note || `loaded in ${camera.name}`);
    })();
    return getRoll(db, roll.id);
  });

  /**
   * Move a part-shot roll to another camera, or take it out (camera_id null) to finish later.
   * start_frame = the first frame shot in the new camera (default: after the last logged one).
   */
  app.post('/api/rolls/:id/move', async (req) => {
    const b = req.body || {};
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    if (roll.status !== 'loaded') throw new HttpError(409, `Roll is ${roll.status.replace('_', ' ')}, not loaded`);
    const segs = cameraSegments(db, roll.id);
    if (!b.camera_id) {
      if (!roll.camera_id) throw new HttpError(409, 'The roll is already out of the camera');
      db.transaction(() => {
        if (!segs.length) db.prepare('INSERT INTO roll_camera (roll_id, camera_id, start_frame, loaded_on) VALUES (?, ?, 1, ?)').run(roll.id, roll.camera_id, roll.loaded_on);
        db.prepare('UPDATE film_roll SET camera_id = NULL WHERE id = ?').run(roll.id);
        settleBack(db, roll.id);
        logEvent(db, roll.id, 'loaded', 'loaded', 'taken out part-shot');
      })();
      return getRoll(db, roll.id);
    }
    const camera = db.prepare('SELECT * FROM camera WHERE id = ?').get(b.camera_id);
    if (!camera) throw badRequest('unknown camera');
    if (camera.id === roll.camera_id) throw badRequest(`The roll is already in ${camera.name}`);
    if (camera.archived) throw new HttpError(409, `${camera.name} is archived`);
    if (camera.format !== roll.format) throw badRequest(`${camera.name} doesn't take this format`);
    const full = isFull(db, camera);
    if (full) throw new HttpError(409, full);
    const last = db.prepare('SELECT COALESCE(MAX(number), 0) FROM frame WHERE roll_id = ?').pluck().get(roll.id);
    const start = Number(b.start_frame ?? last + 1);
    if (!Number.isInteger(start) || start < 1) throw badRequest('Enter the first frame shot in the new camera');
    db.transaction(() => {
      const ins = db.prepare('INSERT INTO roll_camera (roll_id, camera_id, start_frame, loaded_on) VALUES (?, ?, ?, ?)');
      if (!segs.length && start > 1) ins.run(roll.id, roll.camera_id, 1, roll.loaded_on);
      db.prepare('DELETE FROM roll_camera WHERE roll_id = ? AND start_frame >= ?').run(roll.id, start);
      const prev = cameraSegments(db, roll.id).at(-1);
      if (prev?.camera_id !== camera.id && (prev || start > 1)) ins.run(roll.id, camera.id, start, b.date || nowLocal());
      db.prepare('UPDATE film_roll SET camera_id = ? WHERE id = ?').run(camera.id, roll.id);
      settleBack(db, roll.id, b.back);
      logEvent(db, roll.id, 'loaded', 'loaded', `moved to ${camera.name} from frame ${start}`);
    })();
    return getRoll(db, roll.id);
  });

  /** Put a roll that was loaded but never shot back into stock. It keeps its code for the next time. */
  app.post('/api/rolls/:id/unload', async (req) => {
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    if (roll.status !== 'loaded') throw new HttpError(409, `Roll is ${roll.status.replace('_', ' ')}, not loaded`);
    if (db.prepare('SELECT 1 FROM frame WHERE roll_id = ?').get(roll.id)) throw new HttpError(409, 'This roll has frames logged, so it can\'t go back to stock. Take it out as part-shot instead.');
    db.transaction(() => {
      db.prepare('DELETE FROM roll_camera WHERE roll_id = ?').run(roll.id);
      updateRow(db, 'film_roll', roll.id, { status: 'in_stock', camera_id: null, loaded_on: null, shot_iso: null, ...pick(req.body, ['storage']) });
      settleBack(db, roll.id);
      logEvent(db, roll.id, 'loaded', 'in_stock', 'taken out unused');
    })();
    return getRoll(db, roll.id);
  });

  // Correct the cameras of a roll after the fact: [{ camera_id, start_frame }], or [] / one entry for a single camera.
  app.put('/api/rolls/:id/cameras', async (req) => {
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    const list = (req.body?.cameras || []).map((c) => ({ camera_id: Number(c.camera_id), start_frame: Number(c.start_frame) }))
      .sort((a, b) => a.start_frame - b.start_frame);
    if (!list.length) throw badRequest('Choose a camera');
    if (list[0].start_frame !== 1) throw badRequest('The first camera has to start at frame 1');
    if (list.some((c, i) => !Number.isInteger(c.start_frame) || (i && c.start_frame === list[i - 1].start_frame))) throw badRequest('Each camera needs its own first frame');
    for (const c of list) if (!db.prepare('SELECT 1 FROM camera WHERE id = ?').get(c.camera_id)) throw badRequest('unknown camera');
    const old = new Map(cameraSegments(db, roll.id).map((s) => [`${s.camera_id}:${s.start_frame}`, s.loaded_on]));
    db.transaction(() => {
      db.prepare('DELETE FROM roll_camera WHERE roll_id = ?').run(roll.id);
      if (list.length > 1) {
        const ins = db.prepare('INSERT INTO roll_camera (roll_id, camera_id, start_frame, loaded_on) VALUES (?, ?, ?, ?)');
        for (const c of list) ins.run(roll.id, c.camera_id, c.start_frame, old.get(`${c.camera_id}:${c.start_frame}`) ?? null);
      }
      db.prepare('UPDATE film_roll SET camera_id = ? WHERE id = ?').run(list.at(-1).camera_id, roll.id);
      settleBack(db, roll.id);
    })();
    return getRoll(db, roll.id);
  });

  app.post('/api/rolls/:id/status', async (req) => {
    const b = req.body || {};
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    if (!STATUSES.includes(b.to)) throw badRequest('invalid status');
    if (b.to === 'loaded' && !roll.camera_id && roll.status !== 'loaded') throw badRequest('use /load to load a roll into a camera');
    const fields = withRecipe(db, roll, pick(b, ['lab', 'dev_notes', 'dev_cost_cents', 'scan_setup', 'scan_recipe_id', 'scanned_by', 'folder']));
    const df = STATUS_DATE_FIELD[b.to];
    if (df) fields[df] = b.date || (df.endsWith('_on') && ['loaded_on', 'finished_on'].includes(df) ? nowLocal() : today());
    if (b.to === 'developed' && roll.status === 'exposed' && !roll.lab && !fields.lab) fields.lab = 'home';
    // Finished while out of the camera: go back to showing the last camera it was in.
    if (roll.status === 'loaded' && !roll.camera_id) fields.camera_id = cameraSegments(db, roll.id).at(-1)?.camera_id ?? null;
    db.transaction(() => {
      updateRow(db, 'film_roll', roll.id, { ...fields, status: b.to });
      settleBack(db, roll.id);
      logEvent(db, roll.id, roll.status, b.to, b.note || null);
    })();
    return getRoll(db, roll.id);
  });

  app.get('/api/cameras/loaded', async () => {
    const cams = db.prepare(`SELECT c.*, l.name AS default_lens_name FROM camera c
      LEFT JOIN lens l ON l.id = c.default_lens_id
      WHERE c.archived = 0 OR EXISTS (SELECT 1 FROM film_roll r WHERE r.camera_id = c.id AND r.status = 'loaded') ORDER BY c.name COLLATE NOCASE`).all();
    const loaded = db.prepare(`${ROLL_SELECT} WHERE r.status = 'loaded' AND r.camera_id = ? ORDER BY r.back, r.id`);
    const last = db.prepare('SELECT taken_at, lens_id FROM frame WHERE roll_id = ? ORDER BY number DESC LIMIT 1');
    const used = (r) => String(r.last_frame?.taken_at || r.loaded_on || '').replace(' ', 'T');
    const available = db.prepare(`SELECT COUNT(*) FROM film_roll WHERE status = 'in_stock' AND format = ?`).pluck();
    return cams.map((c) => {
      // One roll, or one for each film back. `roll` is the one used last.
      const rolls = loaded.all(c.id).map((r) => ({ ...decorate(r), last_frame: last.get(r.id) ?? null,
        days_loaded: r.loaded_on ? Math.floor((Date.now() - new Date(r.loaded_on).getTime()) / 86400000) : null }));
      const roll = rolls.reduce((a, b) => (a && used(a) >= used(b) ? a : b), null);
      return { ...c, roll, rolls, days_loaded: roll?.days_loaded ?? null, available_rolls: available.get(c.format) };
    });
  });

  // In-stock rolls matching a camera's format, oldest expiry first (load picker).
  app.get('/api/cameras/:id/loadable', async (req) => {
    const cam = db.prepare('SELECT * FROM camera WHERE id = ?').get(req.params.id);
    if (!cam) throw notFound('Camera not found');
    return db.prepare(`${ROLL_SELECT} WHERE (r.status = 'in_stock' OR (r.status = 'loaded' AND r.camera_id IS NULL)) AND r.format = ?
      ORDER BY r.status = 'in_stock', r.expires_on IS NULL, r.expires_on, r.id`).all(cam.format)
      .map((r) => ({ ...decorate(r), expired: expiredSuggestion(r.expires_on, r.box_iso) }));
  });
}
