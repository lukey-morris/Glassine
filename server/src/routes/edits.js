// Edits to scans, saved looks, and exporting finished copies. Scans themselves are never written to here.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { NONE, cleanEdit, lookOf } from '../develop.js';
import { safeResolve, photosRoot, stemOf } from '../paths.js';
import { writeArgs } from '../tags.js';
import { loadContext } from './exif.js';
import { notFound, badRequest } from '../util.js';

/** A scan's row with its edit as an object, or null. */
export const withEdit = (s) => ({ ...s, edit: s.edit ? JSON.parse(s.edit) : null });

const EXPORTS = 'Edited'; // the folder beside a roll's scans that copies go in
// What a scan may already hold that's worth keeping on a copy, besides what Glassine writes.
const KEEP = ['-EXIF:Artist', '-EXIF:Copyright', '-IPTC:all', '-XMP-dc:all', '-XMP-photoshop:all', '-XMP-iptcCore:all', '-XMP-xmpRights:all'];

export default async function editRoutes(app, { db, config, exiftool, activity, previews }) {
  /** { edits: { [scan id]: edit, or null for none } }. All of them, or none if one can't be saved. */
  app.put('/api/scans/edits', async (req) => {
    const all = Object.entries(req.body?.edits || {});
    if (!all.length) throw badRequest('No edits to save');
    db.transaction(() => {
      for (const [id, from] of all) {
        if (!db.prepare('SELECT 1 FROM scan_file WHERE id = ?').get(Number(id))) throw notFound('That scan is no longer in Glassine');
        const edit = cleanEdit(from);
        if (edit) db.prepare('INSERT INTO scan_edit (scan_id, edit) VALUES (?, ?) ON CONFLICT(scan_id) DO UPDATE SET edit = excluded.edit').run(Number(id), JSON.stringify(edit));
        else db.prepare('DELETE FROM scan_edit WHERE scan_id = ?').run(Number(id));
      }
    })();
    return { saved: all.length };
  });

  const looks = () => db.prepare('SELECT * FROM look ORDER BY id DESC').all().map((l) => ({ ...l, settings: JSON.parse(l.settings) }));
  app.get('/api/looks', async () => looks());
  app.post('/api/looks', async (req, reply) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 60), edit = cleanEdit({ ...NONE, ...lookOf({ ...NONE, ...req.body?.settings }) });
    if (!name) throw badRequest('Give the look a name');
    if (!edit) throw badRequest('Change the light, colour or detail first');
    const id = db.prepare('INSERT INTO look (id, name, settings) VALUES (?, ?, ?)').run(req.body.id ?? null, name, JSON.stringify(lookOf(edit))).lastInsertRowid;
    reply.code(201);
    return looks().find((l) => l.id === Number(id));
  });
  app.delete('/api/looks/:id', async (req, reply) => {
    if (!db.prepare('DELETE FROM look WHERE id = ?').run(req.params.id).changes) throw notFound('That look is already gone');
    reply.code(204);
  });

  /** Puts a finished file beside the scans under a name that's free, so nothing is ever replaced. */
  async function file(tmp, dir, stem, ext) {
    await fsp.mkdir(dir, { recursive: true });
    for (let n = 1; ; n++) {
      const name = `${stem}_edit${n > 1 ? `-${n}` : ''}.${ext}`;
      try { await fsp.copyFile(tmp, path.join(dir, name), fsp.constants.COPYFILE_EXCL); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  }

  const srgbProfile = async () => (await sharp(await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } }).withIccProfile('srgb').png().toBuffer()).metadata()).icc;

  async function exportOne(scan, { type, edge }) {
    const abs = safeResolve(photosRoot(config), scan.path), ext = type === 'tiff' ? 'tif' : 'jpg';
    const tmp = path.join(config.dataDir, 'thumbs', `export-${crypto.randomUUID()}.${ext}`), profile = `${tmp}.icc`;
    try {
      const deep = type === 'tiff', img = await previews.finished(abs, edge, scan.edit || NONE, tmp, { deep });
      // sharp takes 16-bit colours for Display P3 when it adds a profile, and changes them. So a TIFF gets its profile from exiftool.
      if (deep) await fsp.writeFile(profile, await srgbProfile());
      await (deep ? img.tiff({ compression: 'lzw', predictor: 'horizontal' }) : img.withIccProfile('srgb').jpeg({ quality: 94, chromaSubsampling: '4:4:4' })).toFile(tmp);
      const [{ tags }] = loadContext(db, scan.roll_id, [scan.id]);
      await exiftool.run(['-overwrite_original', '-charset', 'filename=utf8', '-TagsFromFile', abs, ...KEEP, ...(deep ? [`-ICC_Profile<=${profile}`] : []), tmp]);
      const { stdout, stderr } = await exiftool.run(writeArgs(tags, tmp));
      if (!/1 image files? (updated|unchanged)/.test(stdout)) throw new Error(stderr.trim() || "The film details couldn't be written");
      const rel = path.posix.join(path.posix.dirname(scan.path), EXPORTS);
      return path.posix.join(rel, await file(tmp, safeResolve(photosRoot(config), rel), stemOf(path.posix.basename(scan.path)), ext));
    } finally { await fsp.rm(tmp, { force: true }); await fsp.rm(profile, { force: true }); }
  }

  app.post('/api/scans/export', async (req) => {
    const { scan_ids: ids = [], type = 'jpeg', edge = null } = req.body || {};
    if (!['jpeg', 'tiff'].includes(type)) throw badRequest('Choose JPEG or TIFF');
    if (edge !== null && !(Number(edge) >= 100)) throw badRequest('That size is too small');
    const scans = ids.map((id) => db.prepare('SELECT s.id, s.path, s.roll_id, e.edit FROM scan_file s LEFT JOIN scan_edit e ON e.scan_id = s.id WHERE s.id = ?').get(Number(id))).filter(Boolean).map(withEdit);
    if (!scans.length) throw badRequest('No frames to export');
    return activity.run('Exporting', scans.length, async (job) => {
      const files = [], failed = [];
      for (const s of scans) { // one at a time, as each can fill a lot of memory
        try { files.push(await exportOne(s, { type, edge: edge === null ? Infinity : Number(edge) })); }
        catch (e) { failed.push({ path: s.path, error: e.code === 'ENOENT' ? 'The scan is missing' : ['EACCES', 'EPERM', 'EROFS'].includes(e.code) ? "Glassine isn't allowed to save in that folder" : e.message }); }
        job.step();
      }
      return { files, failed };
    }, (r) => `Exported ${r.files.length} file${r.files.length === 1 ? '' : 's'}${r.failed.length ? `, ${r.failed.length} failed` : ''}`);
  });
}
