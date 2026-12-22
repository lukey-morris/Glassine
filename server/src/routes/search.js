import { ROLL_SELECT, decorate } from './rolls.js';

export default async function searchRoutes(app, { db }) {
  app.get('/api/search', async (req) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return { rolls: [], frames: [] };
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    const rolls = db.prepare(`${ROLL_SELECT}
      WHERE r.notes LIKE @l ESCAPE '\\' OR r.dev_notes LIKE @l ESCAPE '\\' OR r.code LIKE @l ESCAPE '\\'
        OR r.lab LIKE @l ESCAPE '\\' OR r.supplier LIKE @l ESCAPE '\\' OR r.scan_setup LIKE @l ESCAPE '\\'
        OR r.location LIKE @l ESCAPE '\\' OR r.scanned_by LIKE @l ESCAPE '\\'
        OR r.binder LIKE @l ESCAPE '\\' OR r.binder_note LIKE @l ESCAPE '\\'
        OR (s.manufacturer || ' ' || s.name) LIKE @l ESCAPE '\\'
      ORDER BY r.code DESC LIMIT 100`).all({ l: like }).map(decorate);
    const frames = db.prepare(`SELECT f.*, r.code AS roll_code, r.binder, r.binder_page, s.manufacturer || ' ' || s.name AS stock,
        (SELECT id FROM scan_file sf WHERE sf.frame_id = f.id ORDER BY sf.kind = 'final' DESC LIMIT 1) AS scan_id
      FROM frame f JOIN film_roll r ON r.id = f.roll_id JOIN film_stock s ON s.id = r.stock_id
      WHERE f.notes LIKE @l ESCAPE '\\' OR f.location LIKE @l ESCAPE '\\' OR f.filter LIKE @l ESCAPE '\\' ORDER BY r.code DESC, f.number LIMIT 200`).all({ l: like });
    return { rolls, frames };
  });
}
