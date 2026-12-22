import { pick, updateRow, notFound, badRequest, HttpError } from '../util.js';
import { findPoint } from '../places.js';

const FRAME_FIELDS = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'place_point', 'location', 'filter', 'notes', 'rating', 'flag', 'assumed'];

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
  if ('lat' in fields || 'lng' in fields) return { place_point: null, ...fields };
  if (!('location' in fields)) return fields;
  const own = existing?.lat != null && !existing.place_point;
  if (own || (!place && existing?.location === fields.location)) return fields;
  place ??= findPoint(db, fields.location);
  return { ...fields, lat: place?.lat ?? null, lng: place?.lng ?? null, place_point: place ? 1 : null };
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
    const fields = pick(b, FRAME_FIELDS);
    const clientId = b.client_id || null;

    const run = db.transaction(() => {
      let existing = clientId ? db.prepare('SELECT * FROM frame WHERE client_id = ?').get(clientId) : null;
      if (existing && existing.roll_id !== roll.id) throw new HttpError(409, 'client_id belongs to another roll');
      if (!existing && fields.number != null) {
        existing = db.prepare('SELECT * FROM frame WHERE roll_id = ? AND number = ?').get(roll.id, fields.number);
      }
      if (existing) {
        updateRow(db, 'frame', existing.id, { ...confirm(existing, fields), ...(clientId && !existing.client_id ? { client_id: clientId } : {}) });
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
    const fields = pick(req.body, FRAME_FIELDS);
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
    updateRow(db, 'frame', f.id, confirm(f, pick(req.body, FRAME_FIELDS)));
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
   * Edit several frames together. `set` holds only the fields to change;
   * `append_notes` adds to each frame's note instead of replacing it.
   */
  const BULK_FIELDS = ['lens_id', 'aperture', 'shutter', 'taken_at', 'lat', 'lng', 'place_point', 'location', 'filter', 'notes', 'rating', 'flag', 'assumed'];
  app.post('/api/frames/bulk', async (req) => {
    const ids = [...new Set((req.body?.frame_ids || []).map(Number))];
    if (!ids.length) throw badRequest('Select some frames first');
    const set = pick(req.body.set || {}, BULK_FIELDS);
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
