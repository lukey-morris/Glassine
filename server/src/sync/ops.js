import { pick, insertRow, updateRow } from '../util.js';
import { STATUSES, nextRollCode, today } from '../film.js';
import { normaliseBarcode, rememberBarcode } from '../routes/barcodes.js';
import { isFull, settleBack } from '../cameras.js';
import { checkFormat } from '../routes/formats.js';
import { logEvent } from '../routes/rolls.js';
import { attachExposures } from '../routes/frames.js';
import { cleanMarks } from './marks.js';
import { reminders, statsByYear } from '../routes/insights.js';

const FRAME = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'filter', 'notes', 'assumed', 'focus', 'exposure_mode'];
const EXPOSURE = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'focus', 'exposure_mode', 'filter', 'taken_at', 'lat', 'lng', 'notes'];
const ROLL = `SELECT r.id, r.code, r.stock_id, r.format, r.exposures, r.status, r.camera_id, r.shot_iso, r.loaded_on, r.expires_on, r.log_mode, r.back,
  r.storage, r.lab, r.finished_on, r.sent_on, r.returned_on,
  s.manufacturer || ' ' || s.name AS film, s.box_iso FROM film_roll r JOIN film_stock s ON s.id = r.stock_id`;

/** Everything the phone needs to work without a connection. */
export function phoneState(db) {
  const at = Date.now(); // before reading, so a copy never claims to be newer than it is
  const find = db.prepare(`SELECT id, client_id, ${FRAME.join(', ')}, location, place_point, photo IS NOT NULL AS has_photo FROM frame WHERE roll_id = ? ORDER BY number`);
  const frames = { all: (id) => attachExposures(db, id, find.all(id)) };
  return {
    at,
    adds: 1, // this version takes cameras, lenses, film and rolls added on the phone
    backs: 1, // and more than one roll in a camera with film backs
    cameras: db.prepare('SELECT id, name, format, default_lens_id, log_mode, serial, archived, backs FROM camera ORDER BY name COLLATE NOCASE').all(),
    lenses: db.prepare('SELECT id, name, max_aperture, apertures, serial, archived FROM lens ORDER BY name COLLATE NOCASE').all(),
    stocks: db.prepare(`SELECT id, manufacturer || ' ' || name AS name, box_iso FROM film_stock ORDER BY manufacturer COLLATE NOCASE, name COLLATE NOCASE`).all(),
    formats: db.prepare('SELECT name, exposures FROM film_format ORDER BY name').all(),
    barcodes: db.prepare('SELECT code, stock_id, format, exposures, pack FROM film_barcode').all(),
    loaded: db.prepare(`${ROLL} WHERE r.status = 'loaded' AND r.camera_id IS NOT NULL ORDER BY r.loaded_on DESC`).all().map((r) => ({ ...r, frames: frames.all(r.id) })),
    // Part-shot rolls that were taken out to finish later.
    parked: db.prepare(`${ROLL} WHERE r.status = 'loaded' AND r.camera_id IS NULL ORDER BY r.loaded_on DESC`).all().map((r) => ({ ...r, frames: frames.all(r.id) })),
    in_stock: db.prepare(`${ROLL} WHERE r.status = 'in_stock' ORDER BY r.expires_on IS NULL, r.expires_on, r.id`).all(),
    // Finished rolls that aren't scanned yet, the longest waiting first.
    developing: db.prepare(`${ROLL} WHERE r.status IN ('exposed', 'at_lab', 'developed') ORDER BY COALESCE(r.returned_on, r.sent_on, r.finished_on), r.id`).all().map((r) => ({ ...r, frames: frames.all(r.id) })),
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
  if (ADDS.includes(op.type)) {
    // The phone needs the id. After an older backup is restored there may be none, so it's added again.
    const made = done && madeBy(db, op.id);
    if (made && db.prepare(`SELECT 1 FROM ${op.type === 'roll' ? 'film_roll' : TABLES[op.kind]} WHERE id = ?`).get(made)) return { ok: true, made };
  } else if (done) return { ok: true, ...(done.client_id && { client_id: done.client_id }) };
  const r = await apply(app, db, op);
  if (r.ok) db.prepare('INSERT OR REPLACE INTO sync_op (id, client_id) VALUES (?, ?)').run(String(op.id), r.client_id ?? (r.made ? String(r.made) : null));
  return r;
}

const ADDS = ['add', 'roll'];
const TABLES = { cameras: 'camera', lenses: 'lens', stocks: 'film_stock' };
const IDS = ['camera_id', 'lens_id', 'default_lens_id', 'stock_id', 'roll_id', 'gear_id'];
/** What an earlier change added. Its id is kept in sync_op.client_id. */
const madeBy = (db, id) => Number(db.prepare('SELECT client_id FROM sync_op WHERE id = ?').pluck().get(String(id))) || null;

/** Things the phone added have no id here until they arrive, so later changes name the change that added them. */
function withIds(db, op) {
  const out = { ...op };
  const find = (v) => { const id = madeBy(db, v); if (!id) throw new Error(MISSING); return id; };
  for (const k of IDS) if (typeof out[k] === 'string') out[k] = find(out[k]);
  if (op.type === 'roll' && op.cameras) {
    out.cameras = String(op.cameras).split(',').map((s) => { const [id, start] = s.split(':'); return { camera_id: /^\d+$/.test(id) ? Number(id) : find(id), start_frame: Number(start) }; });
  }
  return out;
}
const MISSING = 'Something this needs couldn\'t be added on your computer';

/** A camera, lens or film from the phone. One that's here already is used instead of adding it twice. */
async function add(call, db, op) {
  if (!TABLES[op.kind] || !String(op.name || '').trim()) return fail('Update Glassine on your computer to sync this');
  if (op.kind === 'stocks') {
    const id = db.prepare(`SELECT id FROM film_stock WHERE manufacturer || ' ' || name = ? COLLATE NOCASE`).pluck().get(`${op.manufacturer} ${op.name}`);
    if (id) return { ok: true, made: id };
    const r = await call('POST', '/api/stocks', { ...pick(op, ['manufacturer', 'name', 'box_iso', 'process']), type: op.film_type });
    return r.ok ? { ok: true, made: r.body.id } : r;
  }
  const same = db.prepare(`SELECT * FROM ${TABLES[op.kind]} WHERE name = @name COLLATE NOCASE ${op.kind === 'cameras' ? 'AND format = @format' : ''}`)
    .all({ name: op.name, ...(op.kind === 'cameras' && { format: op.format }) });
  const serial = (s) => String(s || '').toLowerCase();
  const found = same.find((g) => serial(g.serial) === serial(op.serial))
    || (op.only && same.length === 1 && (!same[0].serial || !op.serial) ? same[0] : null);
  if (found) {
    const fill = { ...(!found.serial && op.serial && { serial: op.serial }), ...(found.archived && !op.archived && { archived: 0 }),
      ...(op.default_lens_id && !found.default_lens_id && { default_lens_id: op.default_lens_id }), ...(op.max_aperture && !found.max_aperture && { max_aperture: op.max_aperture }), ...(op.backs && !found.backs && { backs: 1 }) };
    updateRow(db, TABLES[op.kind], found.id, fill);
    return { ok: true, made: found.id };
  }
  const r = await call('POST', `/api/${op.kind}`, { ...pick(op, op.kind === 'cameras' ? ['name', 'format', 'default_lens_id', 'log_mode', 'serial', 'backs'] : ['name', 'max_aperture', 'serial']), archived: op.archived ? 1 : 0 });
  return r.ok ? { ok: true, made: r.body.id } : r;
}

const ROLL_ADDED = ['stock_id', 'format', 'exposures', 'purchased_on', 'price_cents', 'expires_on', 'storage', 'status', 'camera_id', 'loaded_on', 'shot_iso', 'finished_on', 'lab', 'dev_cost_cents', 'sent_on', 'returned_on', 'scanned_on', 'log_mode'];
/** A roll the phone added, wherever it has got to. Its frames follow as changes of their own. */
function addRoll(db, op) {
  const f = Object.fromEntries(Object.entries(pick(op, ROLL_ADDED)).filter(([, v]) => v != null));
  if (!STATUSES.includes(f.status)) return fail('Update Glassine on your computer to sync this');
  if (!db.prepare('SELECT 1 FROM film_stock WHERE id = ?').get(f.stock_id)) return fail(MISSING);
  try { checkFormat(db, f.format); } catch (e) { return fail(e.message); }
  let segments = op.cameras || [];
  // Its camera has another roll here. Keep it as part-shot rather than have two in one camera.
  const camera = f.status === 'loaded' && f.camera_id && db.prepare('SELECT * FROM camera WHERE id = ?').get(f.camera_id);
  if (camera && isFull(db, camera)) {
    if (!segments.length) segments = [{ camera_id: f.camera_id, start_frame: 1 }];
    delete f.camera_id;
  }
  if (segments.length === 1 && f.camera_id) segments = [];
  const id = db.transaction(() => {
    if (f.status !== 'in_stock') f.code = nextRollCode(db, String(f.loaded_on || f.finished_on || today()).slice(0, 4));
    const made = insertRow(db, 'film_roll', { purchased_on: today(), ...f });
    const ins = db.prepare('INSERT INTO roll_camera (roll_id, camera_id, start_frame, loaded_on) VALUES (?, ?, ?, ?)');
    for (const [i, s] of segments.entries()) ins.run(made, s.camera_id, s.start_frame, i ? null : f.loaded_on ?? null);
    settleBack(db, made, op.back);
    logEvent(db, made, null, f.status, 'added on the iPhone');
    return made;
  })();
  return { ok: true, made: Number(id) };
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
async function apply(app, db, sent) {
  let op;
  try { op = withIds(db, sent); } catch (e) { return fail(e.message); }
  const call = async (method, url, payload) => {
    const res = await app.inject({ method, url, payload });
    if (res.statusCode >= 500) return fail('Something went wrong on your computer');
    const body = res.body ? res.json() : null;
    return res.statusCode < 400 ? { ok: true, body } : fail(body?.error || 'Not accepted');
  };
  const done = (r) => (r.ok ? { ok: true } : r);

  if (op.type === 'add') return add(call, db, op);
  if (op.type === 'roll') {
    try { return addRoll(db, op); } catch (e) { app.log.error(e); return fail('Something went wrong on your computer'); }
  }
  if (op.type === 'barcode') {
    const code = normaliseBarcode(op.barcode);
    if (!code) return fail('That isn\'t a complete barcode');
    if (!db.prepare('SELECT 1 FROM film_barcode WHERE code = ?').get(code)) rememberBarcode(db, code, { ...pick(op, ['stock_id', 'format', 'exposures']), pack: op.pack || 1 });
    return { ok: true };
  }
  if (op.type === 'purchase') {
    const barcode = op.barcode ? normaliseBarcode(op.barcode) : null;
    return done(await call('POST', '/api/rolls/purchase', { ...pick(op, ['stock_id', 'format', 'exposures', 'qty', 'purchased_on', 'expires_on', 'storage', 'unit_price_cents']), ...(barcode && { barcode, pack: op.pack }) }));
  }
  if (op.type === 'gear') {
    if (!['cameras', 'lenses'].includes(op.kind) || !Number.isInteger(op.gear_id)) return fail('Update Glassine on your computer to sync this');
    return done(await call('PATCH', `/api/${op.kind}/${op.gear_id}`, pick(op, ['serial', 'archived', 'name', ...(op.kind === 'cameras' ? ['format', 'default_lens_id', 'backs'] : ['max_aperture'])])));
  }

  if (!['load', 'finish', 'unload', 'reload', 'frame', 'delete_frame', 'exposure', 'delete_exposure', 'stock', 'remove', 'status', 'marks', 'rate'].includes(op.type)) return fail('Update Glassine on your computer to sync this');

  // Ids can be handed out again after restoring a backup, so check it's really the same roll.
  const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(op.roll_id);
  if (!roll && op.type === 'remove') return { ok: true }; // already removed on the computer
  if (!roll || roll.stock_id !== op.stock_id || (op.roll_code && op.roll_code !== roll.code)) return fail('That roll is no longer in Glassine on your computer');

  if (op.type === 'load') {
    if (roll.status !== 'in_stock' && roll.camera_id === op.camera_id) return { ok: true };
    return done(await call('POST', `/api/rolls/${roll.id}/load`, pick(op, ['camera_id', 'shot_iso', 'date', 'back'])));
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
    return done(await call('POST', `/api/rolls/${roll.id}/move`, pick(op, ['camera_id', 'date', 'back'])));
  }
  if (op.type === 'stock') return done(await call('PATCH', `/api/rolls/${roll.id}`, pick(op, ['storage', 'expires_on'])));
  if (op.type === 'remove') {
    if (roll.status !== 'in_stock') return fail('That roll is no longer in stock, so it wasn\'t removed');
    return done(await call('DELETE', `/api/rolls/${roll.id}`));
  }
  if (op.type === 'status') {
    if (!['at_lab', 'developed', 'scanned'].includes(op.to)) return fail('Update Glassine on your computer to sync this');
    if (STATUSES.indexOf(roll.status) >= STATUSES.indexOf(op.to)) return { ok: true }; // a repeat, or the computer is already further on
    if (['in_stock', 'loaded'].includes(roll.status)) return fail('That roll isn\'t finished on your computer');
    return done(await call('POST', `/api/rolls/${roll.id}/status`, pick(op, ['to', 'date', 'lab', 'dev_cost_cents'])));
  }

  if (op.type === 'marks' || op.type === 'rate') {
    const frame = db.prepare('SELECT id, marks_at FROM frame WHERE id = ? AND roll_id = ?').get(op.frame_id, roll.id);
    if (!frame) return fail('That frame is no longer in Glassine on your computer');
    if (op.type === 'rate') {
      const ok = (v, min, max) => v === undefined || (Number.isInteger(v) && v >= min && v <= max);
      if (!ok(op.rating, 0, 5) || !ok(op.flag, -1, 1)) return fail('That rating isn\'t one Glassine knows');
      return done(await call('PATCH', `/api/frames/${frame.id}`, pick(op, ['rating', 'flag'])));
    }
    const marks = cleanMarks(op.marks);
    if (!marks || !Number.isFinite(op.at)) return fail('Those marks can\'t be read. Update Glassine on your computer.');
    // Two iPads can mark the same frame, and an older change can arrive last. The latest one stays.
    if (frame.marks_at > op.at) return { ok: true };
    db.prepare('UPDATE frame SET marks = ?, marks_at = ? WHERE id = ?').run(marks.length ? JSON.stringify(marks) : null, Math.round(op.at), frame.id);
    return { ok: true };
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
