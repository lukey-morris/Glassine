import { pick, insertRow, updateRow, notFound, badRequest, HttpError } from '../util.js';

export const BUILT_IN = ['35mm', '120', 'sheet', 'half_frame'];
const RESERVED = new Set([...BUILT_IN, 'half frame']);
const USERS = ['film_roll', 'camera', 'film_barcode']; // tables that hold a format's name

export function checkFormat(db, format) {
  if (!BUILT_IN.includes(format) && !db.prepare('SELECT 1 FROM film_format WHERE name = ?').get(format)) throw badRequest('Unknown film format');
}

/** Film formats of your own, beside the built-in ones. */
export default async function formatRoutes(app, { db }) {
  const get = (id) => db.prepare('SELECT * FROM film_format WHERE id = ?').get(id);
  const check = (b, id = null) => {
    const f = pick(b, ['name', 'width_mm', 'height_mm', 'exposures']);
    if ('name' in f) {
      f.name = String(f.name ?? '').trim();
      if (!f.name) throw badRequest('Give the format a name');
      const taken = db.prepare('SELECT id FROM film_format WHERE name = ?').pluck().get(f.name);
      if (RESERVED.has(f.name.toLowerCase()) || (taken != null && taken !== id)) throw new HttpError(409, 'There\'s already a format with that name');
    }
    for (const k of ['width_mm', 'height_mm', 'exposures']) if (f[k] != null && !(Number(f[k]) > 0)) throw badRequest('Sizes and exposures have to be more than 0');
    if (f.exposures != null && !Number.isInteger(Number(f.exposures))) throw badRequest('Exposures has to be a whole number');
    return f;
  };

  app.get('/api/formats', async () => db.prepare('SELECT * FROM film_format ORDER BY name').all());
  app.post('/api/formats', async (req, reply) => { reply.code(201); return get(insertRow(db, 'film_format', check({ name: '', ...req.body }))); });
  app.patch('/api/formats/:id', async (req) => {
    const old = get(req.params.id);
    if (!old) throw notFound('Format not found');
    const f = check(req.body, old.id);
    db.transaction(() => {
      updateRow(db, 'film_format', old.id, f);
      if (f.name && f.name !== old.name) for (const t of USERS) db.prepare(`UPDATE ${t} SET format = ? WHERE format = ?`).run(f.name, old.name);
    })();
    return get(old.id);
  });
  app.delete('/api/formats/:id', async (req, reply) => {
    const old = get(req.params.id);
    if (!old) throw notFound('Format not found');
    const [rolls, cameras] = ['film_roll', 'camera'].map((t) => db.prepare(`SELECT COUNT(*) FROM ${t} WHERE format = ?`).pluck().get(old.name));
    if (rolls || cameras) throw new HttpError(409, `Can't delete: ${[rolls && `${rolls} roll${rolls === 1 ? '' : 's'}`, cameras && `${cameras} camera${cameras === 1 ? '' : 's'}`].filter(Boolean).join(' and ')} still use it`);
    db.transaction(() => {
      db.prepare('DELETE FROM film_barcode WHERE format = ?').run(old.name);
      db.prepare('DELETE FROM film_format WHERE id = ?').run(old.id);
    })();
    reply.code(204);
  });
}
