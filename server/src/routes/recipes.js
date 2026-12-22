import { pick, insertRow, updateRow, notFound, badRequest } from '../util.js';

const LIGHTS = ['red', 'green', 'blue', 'white'];
const FIELDS = ['name', 'stock_id', ...LIGHTS, 'camera', 'lens', 'aperture', 'shutter', 'iso', 'notes'];
const SELECT = `SELECT p.*, s.manufacturer || ' ' || s.name AS film,
  (SELECT COUNT(*) FROM film_roll r WHERE r.scan_recipe_id = p.id) AS rolls,
  (SELECT MAX(r.scanned_on) FROM film_roll r WHERE r.scan_recipe_id = p.id) AS last_used
  FROM scan_recipe p LEFT JOIN film_stock s ON s.id = p.stock_id`;

/** A recipe in one line, as kept with the roll and written into the scans. */
export function recipeText(r) {
  const light = LIGHTS.filter((k) => r[k] != null).map((k) => `${k[0].toUpperCase()}${k.slice(1)} ${r[k]}`).join(' / ');
  const exposure = [r.aperture && `f/${r.aperture}`, r.shutter && (/^[\d.]+(\/[\d.]+)?$/.test(r.shutter) ? `${r.shutter}s` : r.shutter), r.iso && `ISO ${r.iso}`].filter(Boolean).join(' ');
  return [r.name, light, r.camera, r.lens, exposure, r.notes?.replace(/\s*\n\s*/g, ', ')].filter(Boolean).join('; ');
}

/**
 * Keeps scan_setup in step with a chosen recipe. The text is taken when the recipe is chosen, so
 * changing a recipe later doesn't rewrite how older rolls were scanned. Text typed by hand has no recipe.
 */
export function withRecipe(db, before, fields) {
  if (fields.scan_recipe_id != null) {
    const id = Number(fields.scan_recipe_id);
    if (id === before.scan_recipe_id) { const { scan_recipe_id, scan_setup, ...rest } = fields; return rest; }
    const r = db.prepare('SELECT * FROM scan_recipe WHERE id = ?').get(id);
    if (!r) throw badRequest('That scan recipe no longer exists');
    return { ...fields, scan_recipe_id: id, scan_setup: recipeText(r) };
  }
  if ('scan_setup' in fields && fields.scan_setup !== before.scan_setup) return { ...fields, scan_recipe_id: null };
  return fields;
}

export default async function recipeRoutes(app, { db }) {
  const get = (id) => { const r = db.prepare(`${SELECT} WHERE p.id = ?`).get(id); return r && { ...r, text: recipeText(r) }; };
  const check = (b) => {
    const f = pick(b, FIELDS);
    if ('name' in f && !(f.name = String(f.name ?? '').trim())) throw badRequest('Give the recipe a name');
    for (const k of [...LIGHTS, 'aperture', 'iso']) if (f[k] != null && !(Number(f[k]) >= 0)) throw badRequest(`${k === 'iso' ? 'ISO' : k[0].toUpperCase() + k.slice(1)} has to be a number`);
    if (f.stock_id != null && !db.prepare('SELECT 1 FROM film_stock WHERE id = ?').get(f.stock_id)) throw badRequest('unknown stock');
    return f;
  };

  app.get('/api/recipes', async () => db.prepare(`${SELECT} ORDER BY last_used IS NULL, last_used DESC, p.id DESC`).all().map((r) => ({ ...r, text: recipeText(r) })));
  app.post('/api/recipes', async (req, reply) => {
    const f = check({ name: '', ...req.body });
    reply.code(201);
    return get(insertRow(db, 'scan_recipe', f));
  });
  app.patch('/api/recipes/:id', async (req) => {
    if (!get(req.params.id)) throw notFound('Recipe not found');
    updateRow(db, 'scan_recipe', req.params.id, check(req.body));
    return get(req.params.id);
  });
  app.delete('/api/recipes/:id', async (req, reply) => {
    if (!db.prepare('DELETE FROM scan_recipe WHERE id = ?').run(req.params.id).changes) throw notFound('Recipe not found');
    reply.code(204); // rolls keep the text
  });
}
