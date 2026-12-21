import fsp from 'node:fs/promises';
import { safeResolve, photosRoot } from '../paths.js';
import { buildTags, writeArgs } from '../tags.js';
import { notFound, badRequest } from '../util.js';
import { nowLocal } from '../film.js';

function loadContext(db, rollId, scanIds) {
  const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(rollId);
  if (!roll) throw notFound('Roll not found');
  const stock = db.prepare('SELECT * FROM film_stock WHERE id = ?').get(roll.stock_id);
  const camera = roll.camera_id ? db.prepare('SELECT * FROM camera WHERE id = ?').get(roll.camera_id) : null;
  const lensById = new Map(db.prepare('SELECT * FROM lens').all().map((l) => [l.id, l]));
  const frames = new Map(db.prepare('SELECT * FROM frame WHERE roll_id = ?').all(roll.id).map((f) => [f.id, f]));
  let scans = db.prepare('SELECT * FROM scan_file WHERE roll_id = ? ORDER BY path').all(roll.id);
  if (Array.isArray(scanIds) && scanIds.length) {
    const want = new Set(scanIds.map(Number));
    scans = scans.filter((s) => want.has(s.id));
  }
  // Lens precedence: the frame's own lens, then the roll's lens, then the camera's default.
  const defaultLens = (roll.lens_id && lensById.get(roll.lens_id))
    || (camera?.default_lens_id ? lensById.get(camera.default_lens_id) : null);
  return scans.map((scan) => {
    const frame = scan.frame_id ? frames.get(scan.frame_id) : null;
    const lens = (frame?.lens_id && lensById.get(frame.lens_id)) || defaultLens || null;
    return { scan, tags: buildTags({ roll, stock, camera, frame, lens }), frame };
  });
}

export default async function exifRoutes(app, { db, config, exiftool }) {
  app.post('/api/rolls/:id/exif/preview', async (req) => {
    const items = loadContext(db, req.params.id, req.body?.scan_ids);
    return items.map(({ scan, tags, frame }) => ({
      scan_id: scan.id,
      path: scan.path,
      frame_number: frame?.number ?? null,
      already_written: scan.exif_written_at,
      original_saved: scan.original_exif != null,
      set: tags.filter((t) => t.value !== ''),
      clear: tags.filter((t) => t.value === '').map((t) => t.tag),
    }));
  });

  app.post('/api/rolls/:id/exif/write', async (req) => {
    const items = loadContext(db, req.params.id, req.body?.scan_ids);
    if (!items.length) throw badRequest('No scans to write. Ingest the roll\'s scans first.');
    const saveOriginal = db.prepare('UPDATE scan_file SET original_exif = ? WHERE id = ? AND original_exif IS NULL');
    const markWritten = db.prepare('UPDATE scan_file SET exif_written_at = ? WHERE id = ?');
    const results = [];
    for (const { scan, tags } of items) {
      const r = { scan_id: scan.id, path: scan.path, ok: false };
      try {
        const abs = safeResolve(photosRoot(config), scan.path);
        await fsp.access(abs, fsp.constants.R_OK | fsp.constants.W_OK);
        // Capture the camera-scan EXIF once, before the first write. Never overwritten afterwards.
        if (scan.original_exif == null) {
          const original = await exiftool.readJson(abs);
          saveOriginal.run(JSON.stringify(original), scan.id);
          r.original_saved = true;
        }
        const { stdout, stderr } = await exiftool.run(writeArgs(tags, abs));
        const errors = stderr.split('\n').filter((l) => /^Error/i.test(l.trim()));
        const warnings = stderr.split('\n').map((l) => l.trim()).filter((l) => /^Warning/i.test(l));
        if (errors.length || !/1 image files? updated/.test(stdout)) {
          r.error = errors.join('; ') || stdout.trim() || stderr.trim() || 'not updated';
        } else {
          r.ok = true;
          markWritten.run(nowLocal().replace('T', ' '), scan.id);
        }
        if (warnings.length) r.warnings = warnings;
      } catch (e) {
        r.error = e.code === 'ENOENT' ? 'File not found' : e.code === 'EACCES' ? 'No permission to write the file' : e.message;
      }
      results.push(r);
    }
    return { ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  });

  app.get('/api/scans/:id/original-exif', async (req) => {
    const s = db.prepare('SELECT original_exif FROM scan_file WHERE id = ?').get(req.params.id);
    if (!s) throw notFound('Scan not found');
    return s.original_exif ? JSON.parse(s.original_exif) : null;
  });

  // Current tags in the file, for checking a write.
  app.get('/api/scans/:id/exif', async (req) => {
    const s = db.prepare('SELECT path FROM scan_file WHERE id = ?').get(req.params.id);
    if (!s) throw notFound('Scan not found');
    return exiftool.readJson(safeResolve(photosRoot(config), s.path));
  });
}
