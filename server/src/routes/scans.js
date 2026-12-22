import { listImages } from './fs.js';
import { toRelative, photosRoot } from '../paths.js';
import { notFound, badRequest, updateRow } from '../util.js';
import { withRecipe } from './recipes.js';
import { logEvent } from './rolls.js';
import { today } from '../film.js';

const KINDS = ['raw_scan', 'inverted', 'final'];

/**
 * Map files to frame numbers. File i (0-based, natural order) → frame i + 1 + offset.
 * overrides: { [fileName or path]: frameNumber | null } (null = skip file).
 */
export function buildMapping(files, frames, { offset = 0, overrides = {} } = {}) {
  const byNumber = new Map(frames.map((f) => [f.number, f]));
  return files.map((file, i) => {
    let number = i + 1 + Number(offset || 0);
    let overridden = false;
    for (const key of [file.path, file.name]) {
      if (Object.prototype.hasOwnProperty.call(overrides, key)) {
        const v = overrides[key];
        number = v === null || v === '' ? null : Number(v);
        overridden = true;
        break;
      }
    }
    const skip = number == null || !Number.isInteger(number) || number < 1;
    const frame = skip ? null : byNumber.get(number) || null;
    return {
      file: file.name,
      path: file.path,
      frame_number: skip ? null : number,
      frame_id: frame?.id ?? null,
      new_frame: !skip && !frame,
      skipped: skip,
      overridden,
    };
  });
}

/**
 * Save a file → frame mapping for a roll: creates missing frames, upserts scan rows,
 * links the folder and optionally marks the roll scanned. Shared by ingest, import and sync.
 */
export function saveMapping(db, roll, folder, mapping, { kind = 'final', mark_scanned = false, scan_setup = null, scan_recipe_id = null, note = null } = {}) {
  return db.transaction(() => {
    let created = 0, saved = 0;
    const frameIds = new Map(db.prepare('SELECT number, id FROM frame WHERE roll_id = ?').all(roll.id).map((f) => [f.number, f.id]));
    const insFrame = db.prepare('INSERT INTO frame (roll_id, number) VALUES (?, ?)');
    const upsert = db.prepare(`INSERT INTO scan_file (roll_id, frame_id, path, kind) VALUES (?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET frame_id = excluded.frame_id, kind = excluded.kind`);
    for (const m of mapping) {
      if (m.skipped) continue;
      let fid = frameIds.get(m.frame_number);
      if (!fid) { fid = insFrame.run(roll.id, m.frame_number).lastInsertRowid; frameIds.set(m.frame_number, fid); created++; }
      upsert.run(roll.id, fid, m.path, kind);
      saved++;
    }
    if (folder != null) db.prepare('UPDATE film_roll SET folder = ? WHERE id = ?').run(folder, roll.id);
    if (mark_scanned && roll.status !== 'scanned') {
      db.prepare("UPDATE film_roll SET status = 'scanned', scanned_on = COALESCE(scanned_on, ?) WHERE id = ?")
        .run(today(), roll.id);
      logEvent(db, roll.id, roll.status, 'scanned', note || `${saved} scans ingested`);
    }
    if (scan_recipe_id || scan_setup) updateRow(db, 'film_roll', roll.id, withRecipe(db, roll, scan_recipe_id ? { scan_recipe_id } : { scan_setup }));
    return { saved, frames_created: created };
  })();
}

export default async function scanRoutes(app, { db, config }) {
  const prepare = async (req) => {
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(req.params.id);
    if (!roll) throw notFound('Roll not found');
    const b = req.body || {};
    const folder = toRelative(photosRoot(config), b.folder ?? roll.folder ?? '');
    if (!folder && !b.allow_root) throw badRequest('Pick the folder that holds this roll\'s scans');
    const files = await listImages(photosRoot(config), folder);
    const frames = db.prepare('SELECT id, number FROM frame WHERE roll_id = ? ORDER BY number').all(roll.id);
    const mapping = buildMapping(files, frames, b);
    const existing = new Map(db.prepare('SELECT path, roll_id, id FROM scan_file WHERE path IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(files.map((f) => f.path))).map((r) => [r.path, r]));
    for (const m of mapping) {
      const ex = existing.get(m.path);
      m.existing_scan_id = ex?.id ?? null;
      m.other_roll = ex && ex.roll_id !== roll.id ? ex.roll_id : null;
    }
    // Duplicate frame targets are allowed (e.g. a raw scan and a final of one frame) but flagged.
    const counts = {};
    for (const m of mapping) if (m.frame_number) counts[m.frame_number] = (counts[m.frame_number] || 0) + 1;
    for (const m of mapping) m.duplicate = !!(m.frame_number && counts[m.frame_number] > 1);
    return { roll, folder, files, frames, mapping };
  };

  app.post('/api/rolls/:id/scans/preview', async (req) => {
    const { roll, folder, frames, mapping } = await prepare(req);
    return {
      roll_id: roll.id,
      folder,
      logged_frames: frames.length,
      exposures: roll.exposures,
      will_create_frames: mapping.filter((m) => m.new_frame).length,
      mapping,
    };
  });

  app.post('/api/rolls/:id/scans/commit', async (req) => {
    const { roll, folder, mapping } = await prepare(req);
    const b = req.body || {};
    const kind = KINDS.includes(b.kind) ? b.kind : 'final';
    const conflicts = mapping.filter((m) => m.other_roll && !m.skipped);
    if (conflicts.length) throw badRequest(`${conflicts.length} file(s) already belong to another roll`);

    const result = saveMapping(db, roll, folder, mapping, { kind, mark_scanned: b.mark_scanned, scan_setup: b.scan_setup, scan_recipe_id: b.scan_recipe_id });
    return { ...result, folder };
  });

  app.patch('/api/scans/:id', async (req) => {
    const b = req.body || {};
    const scan = db.prepare('SELECT * FROM scan_file WHERE id = ?').get(req.params.id);
    if (!scan) throw notFound('Scan not found');
    if (b.kind && !KINDS.includes(b.kind)) throw badRequest('invalid kind');
    db.prepare('UPDATE scan_file SET frame_id = COALESCE(?, frame_id), kind = COALESCE(?, kind) WHERE id = ?')
      .run(b.frame_id ?? null, b.kind ?? null, scan.id);
    return db.prepare('SELECT id, frame_id, path, kind, exif_written_at FROM scan_file WHERE id = ?').get(scan.id);
  });

  // Removes the catalogue row only. Never touches the file on disk.
  app.delete('/api/scans/:id', async (req, reply) => {
    db.prepare('DELETE FROM scan_file WHERE id = ?').run(req.params.id);
    reply.code(204);
  });
}
