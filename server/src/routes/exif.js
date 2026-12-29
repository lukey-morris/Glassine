import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import { safeResolve, photosRoot, isRaw, stemOf } from '../paths.js';
import { buildTags, ratingTags, ratingKey, writeArgs, sidecarTags } from '../tags.js';
import { notFound, badRequest } from '../util.js';
import { cameraSegments, cameraIdFor } from '../cameras.js';
import { attachExposures } from './frames.js';
import { nowLocal } from '../film.js';

/** A roll's scans with the tags each one gets. */
export function loadContext(db, rollId, scanIds) {
  const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(rollId);
  if (!roll) throw notFound('Roll not found');
  const stock = db.prepare('SELECT * FROM film_stock WHERE id = ?').get(roll.stock_id);
  const cameraById = new Map(db.prepare('SELECT * FROM camera').all().map((c) => [c.id, c]));
  const segments = cameraSegments(db, roll.id);
  const frameSize = db.prepare('SELECT width_mm, height_mm FROM film_format WHERE name = ?').get(roll.format);
  const lensById = new Map(db.prepare('SELECT * FROM lens').all().map((l) => [l.id, l]));
  const frames = new Map(attachExposures(db, roll.id, db.prepare('SELECT * FROM frame WHERE roll_id = ?').all(roll.id)).map((f) => [f.id, f]));
  let scans = db.prepare('SELECT * FROM scan_file WHERE roll_id = ? ORDER BY path').all(roll.id);
  if (Array.isArray(scanIds) && scanIds.length) {
    const want = new Set(scanIds.map(Number));
    scans = scans.filter((s) => want.has(s.id));
  }
  return scans.map((scan) => {
    const frame = scan.frame_id ? frames.get(scan.frame_id) : null;
    const camera = cameraById.get(cameraIdFor(roll, segments, frame?.number)) || null;
    // Lens precedence: the frame's own lens, then the roll's lens, then the camera's default.
    const lens = lensById.get(frame?.lens_id) || lensById.get(roll.lens_id) || lensById.get(camera?.default_lens_id) || null;
    return { scan, tags: buildTags({ roll, stock, camera, frame, lens, lensById, frameSize }), frame };
  });
}

/** The .xmp file beside a raw scan, named as Lightroom does: DSCF1.xmp for DSCF1.RAF. */
const sidecarOf = (abs) => { const s = stemOf(abs); return !fs.existsSync(`${s}.xmp`) && fs.existsSync(`${s}.XMP`) ? `${s}.XMP` : `${s}.xmp`; };

export default async function exifRoutes(app, { db, config, exiftool, backups, activity }) {
  /** Write tags into one scan, saving the file's original EXIF first. Never throws. */
  async function writeScan(scan, tags, frame, { full }) {
    const r = { scan_id: scan.id, path: scan.path, ok: false };
    try {
      const abs = safeResolve(photosRoot(config), scan.path);
      const raw = isRaw(abs);
      await fsp.access(abs, raw ? fsp.constants.R_OK : fsp.constants.R_OK | fsp.constants.W_OK);
      if (raw) r.sidecar = path.basename(sidecarOf(abs));
      // Capture the camera-scan EXIF once, before the first write. Never overwritten afterwards.
      if (scan.original_exif == null) {
        const original = db.prepare('SELECT original_exif FROM original_exif_archive WHERE path = ?').pluck().get(scan.path)
          ?? JSON.stringify(await exiftool.readJson(abs));
        db.prepare('UPDATE scan_file SET original_exif = ? WHERE id = ? AND original_exif IS NULL').run(original, scan.id);
        r.original_saved = true;
      }
      const { stdout, stderr } = await exiftool.run(raw ? writeArgs(sidecarTags(tags), sidecarOf(abs)) : writeArgs(tags, abs));
      const errors = stderr.split('\n').filter((l) => /^Error/i.test(l.trim()));
      const warnings = stderr.split('\n').map((l) => l.trim()).filter((l) => /^Warning/i.test(l));
      if (errors.length || !/1 image files? (updated|created|unchanged)/.test(stdout)) {
        r.error = errors.join('; ') || stdout.trim() || stderr.trim() || 'not updated';
      } else {
        r.ok = true;
        if (full) db.prepare('UPDATE scan_file SET exif_written_at = ? WHERE id = ?').run(nowLocal().replace('T', ' '), scan.id);
        db.prepare('UPDATE scan_file SET rating_written = ? WHERE id = ?').run(ratingKey(frame), scan.id);
      }
      if (warnings.length) r.warnings = warnings;
    } catch (e) {
      r.error = e.code === 'ENOENT' ? 'File not found' : e.code === 'EACCES' ? 'No permission to write the file' : e.message;
    }
    return r;
  }

  async function writeAll(jobs, opts) {
    backups.busy++;
    try {
      return await activity.run(opts.full ? 'Writing metadata' : 'Writing ratings', jobs.length, async (job) => {
        const results = [];
        for (const j of jobs) { results.push(await writeScan(j.scan, j.tags, j.frame, opts)); job.step(); }
        return { ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
      }, (r) => `Wrote ${r.ok} file${r.ok === 1 ? '' : 's'}${r.failed ? `, ${r.failed} failed` : ''}`);
    } finally { backups.busy--; }
  }

  app.post('/api/rolls/:id/exif/preview', async (req) => {
    const items = loadContext(db, req.params.id, req.body?.scan_ids);
    return items.map(({ scan, tags, frame }) => ({
      scan_id: scan.id,
      path: scan.path,
      sidecar: isRaw(scan.path) ? `${stemOf(scan.path).split('/').pop()}.xmp` : null,
      frame_number: frame?.number ?? null,
      assumed: frame?.assumed ?? null,
      already_written: scan.exif_written_at,
      original_saved: scan.original_exif != null,
      set: tags.filter((t) => t.value !== ''),
      clear: tags.filter((t) => t.value === '').map((t) => t.tag),
    }));
  });

  app.post('/api/rolls/:id/exif/write', async (req) => {
    const items = loadContext(db, req.params.id, req.body?.scan_ids);
    if (!items.length) throw badRequest('No scans to write. Ingest the roll\'s scans first.');
    return writeAll(items, { full: true });
  });

  // Write only stars and flags into the given scans; every other tag stays as it is.
  app.post('/api/scans/write-ratings', async (req) => {
    const jobs = [];
    for (const id of req.body?.scan_ids || []) {
      const scan = db.prepare('SELECT * FROM scan_file WHERE id = ?').get(Number(id));
      const frame = scan?.frame_id ? db.prepare('SELECT * FROM frame WHERE id = ?').get(scan.frame_id) : null;
      const tags = ratingTags(frame);
      if (tags.length) jobs.push({ scan, frame, tags });
    }
    if (!jobs.length) throw badRequest('None of these images have a rating or flag');
    return writeAll(jobs, { full: false });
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
    const abs = safeResolve(photosRoot(config), s.path);
    const side = isRaw(abs) && sidecarOf(abs);
    return { ...await exiftool.readJson(abs), ...(side && fs.existsSync(side) && await exiftool.readJson(side)) };
  });
}
