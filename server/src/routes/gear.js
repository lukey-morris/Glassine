import { parseApertures } from '../exposure.js';
import { checkFormat } from './formats.js';
import { settleBack } from '../cameras.js';
import { pick, insertRow, updateRow, notFound, badRequest, HttpError } from '../util.js';

// Things that would silently lose their link if this row went away.
const IN_USE = {
  cameras: [['SELECT COUNT(*) FROM film_roll WHERE camera_id = @id OR id IN (SELECT roll_id FROM roll_camera WHERE camera_id = @id)', 'roll']],
  lenses: [['SELECT COUNT(*) FROM frame WHERE lens_id = @id', 'frame']],
  stocks: [['SELECT COUNT(*) FROM film_roll WHERE stock_id = @id', 'roll']],
};

const RESOURCES = {
  stocks: {
    table: 'film_stock',
    // Films you have used come first in the pickers.
    extra: ', (SELECT COUNT(*) FROM film_roll WHERE stock_id = film_stock.id) AS rolls',
    fields: ['manufacturer', 'name', 'box_iso', 'type', 'process', 'notes', 'low_at'],
    required: ['manufacturer', 'name', 'box_iso', 'type', 'process'],
    order: 'manufacturer COLLATE NOCASE, name COLLATE NOCASE',
  },
  cameras: {
    table: 'camera',
    fields: ['name', 'make', 'model', 'format', 'default_lens_id', 'log_mode', 'notes', 'serial', 'archived', 'backs'],
    required: ['name', 'format'],
    order: 'name COLLATE NOCASE',
  },
  lenses: {
    table: 'lens',
    fields: ['name', 'mount', 'focal_mm', 'max_aperture', 'apertures', 'serial', 'archived', 'make'],
    required: ['name'],
    order: 'name COLLATE NOCASE',
  },
};

function sqliteError(e) {
  if (e.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') return new HttpError(409, 'Still in use by other records');
  if (e.code === 'SQLITE_CONSTRAINT_CHECK') return new HttpError(400, 'Invalid value: ' + e.message);
  if (e.code === 'SQLITE_CONSTRAINT_NOTNULL') return new HttpError(400, 'Missing field: ' + e.message);
  return e;
}

export default async function gearRoutes(app, { db }) {
  const check = (f) => {
    if ('apertures' in f) f.apertures = parseApertures(f.apertures);
    if (f.format) checkFormat(db, f.format);
    if ('backs' in f) f.backs = f.backs ? 1 : 0;
    return f;
  };
  for (const [name, r] of Object.entries(RESOURCES)) {
    app.get(`/api/${name}`, async () => db.prepare(`SELECT *${r.extra || ''} FROM ${r.table} ORDER BY ${r.order}`).all());

    app.get(`/api/${name}/:id`, async (req) => {
      const row = db.prepare(`SELECT * FROM ${r.table} WHERE id = ?`).get(req.params.id);
      if (!row) throw notFound();
      return row;
    });

    app.post(`/api/${name}`, async (req, reply) => {
      const fields = check(pick(req.body, r.fields));
      for (const k of r.required) if (fields[k] == null) throw badRequest(`${k} is required`);
      try {
        const id = insertRow(db, r.table, fields);
        reply.code(201);
        return db.prepare(`SELECT * FROM ${r.table} WHERE id = ?`).get(id);
      } catch (e) { throw sqliteError(e); }
    });

    app.patch(`/api/${name}/:id`, async (req) => {
      const fields = check(pick(req.body, r.fields));
      if ('archived' in fields) fields.archived = fields.archived ? 1 : 0;
      if (name === 'cameras' && fields.archived && db.prepare("SELECT 1 FROM film_roll WHERE camera_id = ? AND status = 'loaded'").get(req.params.id)) {
        throw new HttpError(409, 'There\'s film in this camera. Finish the roll or take it out first.');
      }
      const loaded = name === 'cameras' ? db.prepare("SELECT id FROM film_roll WHERE camera_id = ? AND status = 'loaded' ORDER BY loaded_on, id").pluck().all(req.params.id) : [];
      if (fields.backs === 0 && loaded.length > 1) throw new HttpError(409, 'Finish or take out the other rolls first.');
      try {
        if (!db.prepare(`SELECT 1 FROM ${r.table} WHERE id = ?`).get(req.params.id)) throw notFound();
        db.transaction(() => {
          updateRow(db, r.table, req.params.id, fields);
          if (name === 'cameras' && 'backs' in fields) for (const id of loaded) settleBack(db, id);
        })();
      } catch (e) { throw sqliteError(e); }
      return db.prepare(`SELECT * FROM ${r.table} WHERE id = ?`).get(req.params.id);
    });

    app.delete(`/api/${name}/:id`, async (req, reply) => {
      for (const [sql, what] of IN_USE[name] || []) {
        const n = db.prepare(sql).pluck().get({ id: Number(req.params.id) });
        if (n) throw new HttpError(409, `Can't delete: ${n} ${what}${n === 1 ? '' : 's'} still use${n === 1 ? 's' : ''} it`);
      }
      try {
        const n = db.prepare(`DELETE FROM ${r.table} WHERE id = ?`).run(req.params.id).changes;
        if (!n) throw notFound();
      } catch (e) { throw sqliteError(e); }
      reply.code(204);
    });
  }
}
