import { pick, updateRow, notFound, HttpError } from '../util.js';

const FRAME_FIELDS = ['number', 'lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'location', 'notes'];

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
        updateRow(db, 'frame', existing.id, { ...fields, ...(clientId && !existing.client_id ? { client_id: clientId } : {}) });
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
    if (!db.prepare('SELECT 1 FROM frame WHERE id = ?').get(req.params.id)) throw notFound('Frame not found');
    try { updateRow(db, 'frame', req.params.id, fields); }
    catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'That frame number is already used on this roll');
      throw e;
    }
    return getFrame(db, req.params.id);
  });

  // Patch by client id (offline edits to a frame that was created offline).
  app.patch('/api/frames/by-client/:cid', async (req) => {
    const f = db.prepare('SELECT id FROM frame WHERE client_id = ?').get(req.params.cid);
    if (!f) throw notFound('Frame not found');
    updateRow(db, 'frame', f.id, pick(req.body, FRAME_FIELDS));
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

}
