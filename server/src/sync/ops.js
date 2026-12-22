import { pick } from '../util.js';
import { STATUSES } from '../film.js';
import { normaliseBarcode } from '../routes/barcodes.js';
import { attachExposures } from '../routes/frames.js';
import { reminders, statsByYear } from '../routes/insights.js';

const FRAME = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'filter', 'notes', 'assumed', 'focus', 'exposure_mode'];
const EXPOSURE = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'focus', 'exposure_mode', 'filter', 'taken_at', 'lat', 'lng', 'notes'];
const ROLL = `SELECT r.id, r.code, r.stock_id, r.format, r.exposures, r.status, r.camera_id, r.shot_iso, r.loaded_on, r.expires_on, r.log_mode,
  r.storage, r.lab, r.finished_on, r.sent_on, r.returned_on,
  s.manufacturer || ' ' || s.name AS film, s.box_iso FROM film_roll r JOIN film_stock s ON s.id = r.stock_id`;

/** Everything the phone needs to work without a connection. */
export function phoneState(db) {
  const at = Date.now(); // before reading, so a copy never claims to be newer than it is
  const find = db.prepare(`SELECT id, client_id, ${FRAME.join(', ')}, location, place_point, photo IS NOT NULL AS has_photo FROM frame WHERE roll_id = ? ORDER BY number`);
  const frames = { all: (id) => attachExposures(db, id, find.all(id)) };
  return {
    at,
    cameras: db.prepare('SELECT id, name, format, default_lens_id, log_mode, serial, archived FROM camera ORDER BY name COLLATE NOCASE').all(),
    lenses: db.prepare('SELECT id, name, max_aperture, apertures, serial, archived FROM lens ORDER BY name COLLATE NOCASE').all(),
    stocks: db.prepare(`SELECT id, manufacturer || ' ' || name AS name, box_iso FROM film_stock ORDER BY manufacturer COLLATE NOCASE, name COLLATE NOCASE`).all(),
    formats: db.prepare('SELECT name, exposures FROM film_format ORDER BY name').all(),
    barcodes: db.prepare('SELECT code, stock_id, format, exposures, pack FROM film_barcode').all(),
    loaded: db.prepare(`${ROLL} WHERE r.status = 'loaded' AND r.camera_id IS NOT NULL ORDER BY r.loaded_on DESC`).all().map((r) => ({ ...r, frames: frames.all(r.id) })),
    // Part-shot rolls that were taken out to finish later.
    parked: db.prepare(`${ROLL} WHERE r.status = 'loaded' AND r.camera_id IS NULL ORDER BY r.loaded_on DESC`).all().map((r) => ({ ...r, frames: frames.all(r.id) })),
    in_stock: db.prepare(`${ROLL} WHERE r.status = 'in_stock' ORDER BY r.expires_on IS NULL, r.expires_on, r.id`).all(),
    // Finished rolls that aren't scanned yet, the longest waiting first.
    developing: db.prepare(`${ROLL} WHERE r.status IN ('exposed', 'at_lab', 'developed') ORDER BY COALESCE(r.returned_on, r.sent_on, r.finished_on), r.id`).all(),
    labs: db.prepare(`SELECT lab FROM film_roll WHERE lab IS NOT NULL AND lab NOT IN ('', 'home') GROUP BY lab ORDER BY MAX(COALESCE(sent_on, returned_on, '')) DESC, lab LIMIT 10`).pluck().all(),
    low: reminders(db).filter((r) => r.kind === 'low').map((r) => pick(r, ['stock_id', 'stock', 'format', 'left'])),
    stats: statsByYear(db),
  };
}

const fail = (error) => ({ ok: false, error });

/**
 * Apply one change from the phone. The phone repeats changes until it hears back, possibly several
 * at once, so what was done is remembered: loading a roll again after it was taken out would be
 * wrong, a removed roll's id can belong to a newer one, and an old edit of a frame could undo a newer one.
 */
export async function applyOp(app, db, op) {
  if (!op.id) return fail('Missing id');
  const done = db.prepare('SELECT client_id FROM sync_op WHERE id = ?').get(String(op.id));
  if (done) return { ok: true, ...(done.client_id && { client_id: done.client_id }) };
  const r = await apply(app, db, op);
  if (r.ok) db.prepare('INSERT INTO sync_op (id, client_id) VALUES (?, ?)').run(String(op.id), r.client_id ?? null);
  return r;
}

let queue = Promise.resolve();
/** Apply changes in order: loading a roll comes before its frames. One phone or route at a time, as the same change can arrive by Wi-Fi and by relay. */
export function applyOps(app, db, ops) {
  const run = queue.then(async () => {
    const results = [];
    for (const op of ops) results.push({ id: op?.id ?? null, ...await applyOp(app, db, op || {}), ...(op?.client_id && { sent_as: op.client_id }) });
    return results;
  });
  queue = run.catch(() => {});
  return run;
}

/** Goes through the normal API, so the same rules hold. */
async function apply(app, db, op) {
  const call = async (method, url, payload) => {
    const res = await app.inject({ method, url, payload });
    if (res.statusCode >= 500) return fail('Something went wrong on your computer');
    const body = res.body ? res.json() : null;
    return res.statusCode < 400 ? { ok: true, body } : fail(body?.error || 'Not accepted');
  };
  const done = (r) => (r.ok ? { ok: true } : r);

  if (op.type === 'purchase') {
    const barcode = op.barcode ? normaliseBarcode(op.barcode) : null;
    return done(await call('POST', '/api/rolls/purchase', { ...pick(op, ['stock_id', 'format', 'exposures', 'qty', 'purchased_on', 'expires_on', 'storage', 'unit_price_cents']), ...(barcode && { barcode, pack: op.pack }) }));
  }
  if (op.type === 'gear') {
    if (!['cameras', 'lenses'].includes(op.kind) || !Number.isInteger(op.gear_id)) return fail('Update Glassine on your computer to sync this');
    return done(await call('PATCH', `/api/${op.kind}/${op.gear_id}`, pick(op, ['serial', 'archived'])));
  }

  if (!['load', 'finish', 'unload', 'reload', 'frame', 'delete_frame', 'exposure', 'delete_exposure', 'stock', 'remove', 'status'].includes(op.type)) return fail('Update Glassine on your computer to sync this');

  // Ids can be handed out again after restoring a backup, so check it's really the same roll.
  const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(op.roll_id);
  if (!roll && op.type === 'remove') return { ok: true }; // already removed on the computer
  if (!roll || roll.stock_id !== op.stock_id || (op.roll_code && op.roll_code !== roll.code)) return fail('That roll is no longer in Glassine on your computer');

  if (op.type === 'load') {
    if (roll.status !== 'in_stock' && roll.camera_id === op.camera_id) return { ok: true };
    return done(await call('POST', `/api/rolls/${roll.id}/load`, pick(op, ['camera_id', 'shot_iso', 'date'])));
  }
  if (op.type === 'finish') {
    if (roll.status !== 'loaded') return { ok: true };
    return done(await call('POST', `/api/rolls/${roll.id}/status`, { to: 'exposed', date: op.date }));
  }

  if (op.type === 'unload') {
    if (roll.status !== 'loaded') return fail('That roll is no longer in a camera on your computer');
    if (op.to === 'in_stock') return done(await call('POST', `/api/rolls/${roll.id}/unload`, pick(op, ['storage'])));
    if (roll.camera_id) { // else it's already out
      const r = await call('POST', `/api/rolls/${roll.id}/move`, { camera_id: null });
      if (!r.ok) return r;
    }
    return done(await call('PATCH', `/api/rolls/${roll.id}`, pick(op, ['storage'])));
  }
  if (op.type === 'reload') {
    if (roll.status === 'loaded' && roll.camera_id === op.camera_id) return { ok: true };
    return done(await call('POST', `/api/rolls/${roll.id}/move`, pick(op, ['camera_id', 'date'])));
  }
  if (op.type === 'stock') return done(await call('PATCH', `/api/rolls/${roll.id}`, pick(op, ['storage', 'expires_on'])));
  if (op.type === 'remove') {
    if (roll.status !== 'in_stock') return fail('That roll is no longer in stock, so it wasn\'t removed');
    return done(await call('DELETE', `/api/rolls/${roll.id}`));
  }
  if (op.type === 'status') {
    if (!['at_lab', 'developed'].includes(op.to)) return fail('Update Glassine on your computer to sync this');
    if (STATUSES.indexOf(roll.status) >= STATUSES.indexOf(op.to)) return { ok: true }; // a repeat, or the computer is already further on
    if (['in_stock', 'loaded'].includes(roll.status)) return fail('That roll isn\'t finished on your computer');
    return done(await call('POST', `/api/rolls/${roll.id}/status`, pick(op, ['to', 'date', 'lab', 'dev_cost_cents'])));
  }

  if (!op.client_id) return fail('Missing client_id');
  if (op.type === 'delete_frame') {
    // frame_id finds a frame logged on the computer, which may have no client_id. Already gone is fine.
    db.prepare('DELETE FROM frame WHERE roll_id = ? AND (client_id = ? OR (client_id IS NULL AND id = ?))').run(roll.id, op.client_id, op.frame_id ?? null);
    return { ok: true };
  }
  if (op.type === 'exposure') return done(await call('POST', `/api/rolls/${roll.id}/exposures`, { ...pick(op, EXPOSURE), client_id: op.client_id }));
  if (op.type === 'delete_exposure') return done(await call('DELETE', `/api/exposures/${encodeURIComponent(op.client_id)}`));
  const fields = pick(op, FRAME);
  const mine = db.prepare('SELECT 1 FROM frame WHERE client_id = ?').get(op.client_id);
  const taken = !mine && db.prepare('SELECT client_id FROM frame WHERE roll_id = ? AND number = ?').get(roll.id, fields.number);
  // The same frame was also logged on the computer: add what the phone knows, and clear nothing.
  if (taken) for (const k of Object.keys(fields)) if (fields[k] == null || k === 'assumed') delete fields[k];
  const r = await call('POST', `/api/rolls/${roll.id}/frames`, { ...fields, client_id: op.client_id });
  return r.ok ? { ok: true, client_id: r.body.client_id } : r;
}
