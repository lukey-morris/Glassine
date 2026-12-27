import { pick, insertRow, updateRow, notFound, badRequest, HttpError } from '../util.js';
import { findPoint } from '../places.js';
import { checkExposure } from '../exposure.js';
import crypto from 'node:crypto';

const FRAME_FIELDS = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'place_point', 'location', 'filter', 'notes', 'rating', 'flag', 'assumed', 'focus', 'exposure_mode'];
const EXPOSURE_FIELDS = ['lens_id', 'aperture', 'shutter', 'exposure_comp', 'focus', 'exposure_mode', 'filter', 'taken_at', 'lat', 'lng', 'notes'];

/** Gives each frame of a multiple exposure its later exposures, as frame.exposures. */
export function attachExposures(db, rollId, frames) {
  const by = new Map(frames.map((f) => [f.id, f]));
  for (const e of db.prepare(`SELECT e.*, l.name AS lens_name FROM exposure e JOIN frame f ON f.id = e.frame_id
    LEFT JOIN lens l ON l.id = e.lens_id WHERE f.roll_id = ? ORDER BY e.id`).all(rollId)) (by.get(e.frame_id).exposures ??= []).push(e);
  return frames;
}

/** Setting a carried-over value by hand confirms it, unless the caller says otherwise. */
function confirm(existing, fields) {
  if (!existing?.assumed || 'assumed' in fields) return fields;
  const left = existing.assumed.split(',').filter((k) => !(k in fields));
  return { ...fields, assumed: left.join(',') || null };
}

/**
 * Keeps a frame's point in step with its place name. `place` is the point of a place picked from
 * the search; without one, the name itself is looked up. It never replaces a point from GPS or one set by hand.
 */
function withPoint(db, existing, fields, place) {
  if ('lat' in fields || 'lng' in fields) return moved(existing, fields);
  if (!('location' in fields)) return fields;
  const own = existing?.lat != null && !existing.place_point;
  if (own || (!place && existing?.location === fields.location)) return fields;
  place ??= findPoint(db, fields.location);
  return { ...fields, lat: place?.lat ?? null, lng: place?.lng ?? null, place_point: place ? 1 : null };
}
/**
 * A point set by hand or by GPS isn't the middle of a named place any more. Taking a point away takes
 * its place name too, or the map would put a point back from the name.
 */
function moved(existing, fields) {
  if (!('lat' in fields || 'lng' in fields)) return fields;
  return { place_point: null, ...(fields.lat === null && existing?.lat != null ? { location: null } : {}), ...fields };
}
const pointOf = (b) => (Number.isFinite(b?.place?.lat) && Number.isFinite(b?.place?.lng) ? b.place : null);

const getFrame = (db, id) => db.prepare(`SELECT f.*, l.name AS lens_name FROM frame f
  LEFT JOIN lens l ON l.id = f.lens_id WHERE f.id = ?`).get(id);

export default async function frameRoutes(app, { db }) {
  /**
   * Add a frame. Idempotent for offline sync:
   *  - same client_id again → returns (and updates) the existing frame, no duplicate;
   *  - same frame number on the roll → updates that frame (the physical frame is the identity).
   */
  app.post('/api/rolls/:id/frames', async (req, reply) => {
    const roll = db.prepare('SELECT id FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    const b = req.body || {};
    const fields = checkExposure(pick(b, FRAME_FIELDS));
    const clientId = b.client_id || null;

    const run = db.transaction(() => {
      let existing = clientId ? db.prepare('SELECT * FROM frame WHERE client_id = ?').get(clientId) : null;
      if (existing && existing.roll_id !== roll.id) throw new HttpError(409, 'client_id belongs to another roll');
      if (!existing && fields.number != null) {
        existing = db.prepare('SELECT * FROM frame WHERE roll_id = ? AND number = ?').get(roll.id, fields.number);
      }
      if (existing) {
        updateRow(db, 'frame', existing.id, { ...confirm(existing, moved(existing, fields)), ...(clientId && !existing.client_id ? { client_id: clientId } : {}) });
        return { id: existing.id, created: false };
      }
      if (fields.number == null) {
        fields.number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 FROM frame WHERE roll_id = ?').pluck().get(roll.id);
      }
      const keys = Object.keys(fields);
      const id = db.prepare(`INSERT INTO frame (roll_id, client_id, ${keys.join(', ')})
        VALUES (@roll_id, @client_id, ${keys.map((k) => '@' + k).join(', ')})`)
        .run({ ...fields, roll_id: roll.id, client_id: clientId }).lastInsertRowid;
      return { id, created: true };
    });
    let result;
    try { result = run(); }
    catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'That frame number is already used on this roll');
      throw e;
    }
    reply.code(result.created ? 201 : 200);
    return getFrame(db, result.id);
  });

  app.patch('/api/frames/:id', async (req) => {
    const fields = checkExposure(pick(req.body, FRAME_FIELDS));
    const existing = db.prepare('SELECT * FROM frame WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('Frame not found');
    try { updateRow(db, 'frame', existing.id, confirm(existing, withPoint(db, existing, fields, pointOf(req.body)))); }
    catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'That frame number is already used on this roll');
      throw e;
    }
    return getFrame(db, req.params.id);
  });

  // Patch by client id (offline edits to a frame that was created offline).
  app.patch('/api/frames/by-client/:cid', async (req) => {
    const f = db.prepare('SELECT * FROM frame WHERE client_id = ?').get(req.params.cid);
    if (!f) throw notFound('Frame not found');
    updateRow(db, 'frame', f.id, confirm(f, moved(f, checkExposure(pick(req.body, FRAME_FIELDS)))));
    return getFrame(db, f.id);
  });

  app.delete('/api/frames/:id', async (req, reply) => {
    const n = db.prepare('DELETE FROM frame WHERE id = ?').run(req.params.id).changes;
    if (!n) throw notFound('Frame not found');
    reply.code(204);
  });

  app.delete('/api/frames/by-client/:cid', async (req, reply) => {
    db.prepare('DELETE FROM frame WHERE client_id = ?').run(req.params.cid);
    reply.code(204); // idempotent: already gone is fine
  });

  /**
   * Delete several frames, or with `details_only` just what was logged about them: the frame keeps its number,
   * scan and rating. The answer's `undo` brings everything back, with exposures, photos and scans.
   */
  const DETAILS = [...FRAME_FIELDS.filter((k) => !['number', 'rating', 'flag'].includes(k)), 'photo'];
  const deleted = new Map();
  app.post('/api/frames/delete', async (req) => {
    const ids = JSON.stringify([...new Set((req.body?.frame_ids || []).map(Number))]);
    const among = 'IN (SELECT value FROM json_each(?))';
    const details = !!req.body?.details_only;
    const kept = {
      details,
      frames: db.prepare(`SELECT * FROM frame WHERE id ${among}`).all(ids),
      exposures: db.prepare(`SELECT * FROM exposure WHERE frame_id ${among} ORDER BY id`).all(ids),
      scans: db.prepare(`SELECT id, frame_id FROM scan_file WHERE frame_id ${among}`).all(ids),
    };
    if (!kept.frames.length) throw notFound('Those frames are already gone');
    if (details) {
      db.transaction(() => {
        db.prepare(`UPDATE frame SET ${DETAILS.map((k) => `${k} = NULL`).join(', ')} WHERE id ${among}`).run(ids);
        db.prepare(`DELETE FROM exposure WHERE frame_id ${among}`).run(ids);
      })();
    } else db.prepare(`DELETE FROM frame WHERE id ${among}`).run(ids);
    const undo = crypto.randomUUID();
    deleted.set(undo, kept);
    if (deleted.size > 20) deleted.delete(deleted.keys().next().value);
    return { deleted: kept.frames.length, scans: kept.scans.length, undo };
  });
  app.post('/api/frames/undelete', async (req) => {
    const kept = deleted.get(req.body?.undo);
    if (!kept) throw new HttpError(409, "That can't be brought back any more");
    try {
      db.transaction(() => {
        for (const f of kept.frames) if (kept.details) updateRow(db, 'frame', f.id, pick(f, DETAILS)); else insertRow(db, 'frame', f);
        for (const e of kept.exposures) insertRow(db, 'exposure', e);
        for (const s of kept.scans) db.prepare('UPDATE scan_file SET frame_id = ? WHERE id = ? AND frame_id IS NULL').run(s.frame_id, s.id);
      })();
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw new HttpError(409, "That can't be brought back, because the roll has changed since");
      throw e;
    }
    deleted.delete(req.body.undo);
    return { restored: kept.frames.length };
  });

  /**
   * Edit several frames together. `set` holds only the fields to change;
   * `append_notes` adds to each frame's note instead of replacing it.
   */
  const BULK_FIELDS = ['lens_id', 'aperture', 'shutter', 'taken_at', 'lat', 'lng', 'place_point', 'location', 'filter', 'notes', 'rating', 'flag', 'assumed', 'focus', 'exposure_mode'];
  app.post('/api/frames/bulk', async (req) => {
    const ids = [...new Set((req.body?.frame_ids || []).map(Number))];
    if (!ids.length) throw badRequest('Select some frames first');
    const set = checkExposure(pick(req.body.set || {}, BULK_FIELDS));
    const extra = String(req.body.append_notes || '').trim();
    if (!Object.keys(set).length && !extra) throw badRequest('Nothing to change');
    const get = db.prepare('SELECT * FROM frame WHERE id = ?');
    db.transaction(() => {
      for (const id of ids) {
        const f = get.get(id);
        if (!f) throw notFound('Frame not found');
        const fields = confirm(f, withPoint(db, f, set, pointOf(req.body)));
        updateRow(db, 'frame', id, extra ? { ...fields, notes: [f.notes, extra].filter(Boolean).join('\n') } : fields);
      }
    })();
    return { updated: ids.length };
  });

  /**
   * Another exposure on a frame that's already logged. Sending the same client_id again changes that exposure.
   */
  app.post('/api/rolls/:id/exposures', async (req, reply) => {
    const b = req.body || {};
    const fields = checkExposure(pick(b, EXPOSURE_FIELDS));
    const frame = db.prepare('SELECT id FROM frame WHERE roll_id = ? AND number = ?').get(req.params.id, Number(b.number));
    if (!frame) throw notFound('Log the frame first, then add another exposure to it');
    const cid = b.client_id || crypto.randomUUID();
    const old = db.prepare('SELECT e.id, f.roll_id FROM exposure e JOIN frame f ON f.id = e.frame_id WHERE e.client_id = ?').get(cid);
    if (old && old.roll_id !== Number(req.params.id)) throw new HttpError(409, 'client_id belongs to another roll');
    if (old) updateRow(db, 'exposure', old.id, { ...fields, frame_id: frame.id });
    else insertRow(db, 'exposure', { ...fields, frame_id: frame.id, client_id: cid });
    reply.code(old ? 200 : 201);
    return db.prepare('SELECT * FROM exposure WHERE client_id = ?').get(cid);
  });
  app.delete('/api/exposures/:cid', async (req, reply) => {
    db.prepare('DELETE FROM exposure WHERE client_id = ?').run(req.params.cid);
    reply.code(204); // already gone is fine
  });

  // Create empty frames from..to where they don't exist yet (cataloguing old, unlogged negatives).
  app.post('/api/rolls/:id/frames/range', async (req) => {
    const roll = db.prepare('SELECT id FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    const from = Number(req.body?.from ?? 1), to = Number(req.body?.to);
    if (![from, to].every(Number.isInteger) || from < 0 || to < from || to - from >= 200) throw badRequest('Choose a range of up to 200 frames');
    const ins = db.prepare('INSERT INTO frame (roll_id, number) VALUES (?, ?) ON CONFLICT(roll_id, number) DO NOTHING');
    let created = 0;
    db.transaction(() => { for (let n = from; n <= to; n++) created += ins.run(roll.id, n).changes; })();
    return { created };
  });

}
