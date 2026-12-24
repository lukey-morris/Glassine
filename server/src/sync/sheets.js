// Contact sheets for the iPad: which rolls have scans, and one roll's frames with their pictures.
import { notFound } from '../util.js';

const SHEET = `SELECT r.id, r.stock_id, r.code, r.format, r.status, r.loaded_on, r.scanned_on, s.manufacturer || ' ' || s.name AS film, s.box_iso, r.shot_iso,
  (SELECT group_concat(name, ', ') FROM (SELECT DISTINCT c.name FROM camera c WHERE c.id = r.camera_id OR c.id IN (SELECT camera_id FROM roll_camera WHERE roll_id = r.id))) AS camera,
  (SELECT COUNT(DISTINCT frame_id) FROM scan_file WHERE roll_id = r.id AND frame_id IS NOT NULL) AS frames,
  (SELECT COUNT(*) FROM frame WHERE roll_id = r.id AND marks IS NOT NULL) AS marked,
  f.width_mm, f.height_mm
  FROM film_roll r JOIN film_stock s ON s.id = r.stock_id LEFT JOIN film_format f ON f.name = r.format
  WHERE EXISTS (SELECT 1 FROM scan_file WHERE roll_id = r.id AND frame_id IS NOT NULL)`;

/** Rolls with scans, the newest first. */
export const sheets = (db) => db.prepare(`${SHEET} ORDER BY COALESCE(r.scanned_on, r.returned_on, r.loaded_on, r.purchased_on) DESC, r.id DESC`).all();

/** One roll's scanned frames, each with one scan: the finished version if there is one. */
export async function sheet(db, previews, id) {
  const roll = db.prepare(`${SHEET} AND r.id = ?`).get(id);
  if (!roll) throw notFound('That roll has no scans on your computer');
  const rows = db.prepare(`SELECT f.id, f.number, f.aperture, f.shutter, f.assumed, f.notes, f.rating, f.flag, f.marks, f.marks_at, l.name AS lens, sf.id AS scan_id, sf.path
    FROM frame f JOIN scan_file sf ON sf.id = (SELECT id FROM scan_file WHERE frame_id = f.id
      ORDER BY CASE kind WHEN 'final' THEN 0 WHEN 'inverted' THEN 1 ELSE 2 END, path LIMIT 1)
    LEFT JOIN lens l ON l.id = f.lens_id WHERE f.roll_id = ? ORDER BY f.number`).all(roll.id);
  const frames = await Promise.all(rows.map(async ({ path, marks, ...f }) => ({ ...f, marks: marks ? JSON.parse(marks) : [], version: await previews.version(path) })));
  return { ...roll, frames };
}

/** The file of a smaller copy of a scan. null if the iPad has stopped waiting for it. */
export async function sheetPicture(db, previews, scanId, size, gone) {
  const rel = db.prepare('SELECT path FROM scan_file WHERE id = ?').pluck().get(scanId);
  if (!rel) throw notFound('That scan is no longer in Glassine on your computer');
  return previews.make(rel, size === 'large' ? 'large' : 'print', { gone });
}
