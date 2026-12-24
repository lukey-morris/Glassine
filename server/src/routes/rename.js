// Optional renaming of a roll's scans to match the negatives: 2026-014_22.dng.
// Previewed first, never overwrites a file, and can be undone.
import fs from 'node:fs';
import path from 'node:path';
import { safeResolve, photosRoot, isRaw } from '../paths.js';
import { notFound, badRequest, HttpError } from '../util.js';

const SUFFIX = { final: '', inverted: '_inverted', raw_scan: '_raw' };
const dirOf = (p) => p.split('/').slice(0, -1).join('/');
const baseOf = (p) => p.split('/').pop();
const join = (dir, name) => (dir ? `${dir}/${name}` : name);
const stem = (name) => name.slice(0, name.length - path.extname(name).length);
const isOriginal = (name) => isRaw(name) || /\.dng$/i.test(name);

export default async function renameRoutes(app, { db, config, backups }) {
  /** Turn [{ scan, name }] into a checked plan. `ok: false` items say why they can't be renamed. */
  function check(items) {
    const root = photosRoot(config);
    const abs = (p) => safeResolve(root, p);
    const moving = new Set(items.map((i) => i.scan.path.toLowerCase()));
    const targets = new Map();
    return items.map(({ scan, name }) => {
      const to = join(dirOf(scan.path), name);
      const r = { scan_id: scan.id, from: scan.path, to, file: baseOf(scan.path), new_name: name, ok: true };
      const key = to.toLowerCase(); // macOS and Windows folders ignore case
      if (to === scan.path) r.same = true;
      else if (!fs.existsSync(abs(scan.path))) { r.ok = false; r.problem = 'File is missing'; }
      else if (targets.has(key)) { r.ok = false; r.problem = 'Two scans would get this name'; }
      else if (!moving.has(key) && fs.existsSync(abs(to))) { r.ok = false; r.problem = 'A file with this name already exists'; }
      targets.set(key, scan.id);
      return r;
    });
  }

  function plan(rollId) {
    const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(rollId);
    if (!roll) throw notFound('Roll not found');
    if (!roll.code) throw badRequest('Give the roll a code first');
    if (/[\\/:*?"<>|]/.test(roll.code)) throw badRequest('The roll code has characters that can\'t be used in a file name');
    const scans = db.prepare(`SELECT sf.*, f.number FROM scan_file sf JOIN frame f ON f.id = sf.frame_id
      WHERE sf.roll_id = ? ORDER BY f.number, sf.path`).all(roll.id);
    const used = new Set();
    return check(scans.map((scan) => {
      const ext = path.extname(scan.path);
      const base = `${roll.code}_${String(scan.number).padStart(2, '0')}${SUFFIX[scan.kind] || ''}`;
      let name = base + ext;
      for (let n = 2; used.has(join(dirOf(scan.path), name).toLowerCase()); n++) name = `${base}-${n}${ext}`;
      used.add(join(dirOf(scan.path), name).toLowerCase());
      return { scan, name };
    }));
  }

  /**
   * Files that have to keep matching their image: sidecars (DSCF1.xmp from Lightroom, DSCF1.jpg.xmp from darktable),
   * and the raw file a JPEG was made from, which would otherwise look like another scan.
   */
  function sidecars(items, abs) {
    const out = [];
    const byStem = new Map();
    const names = new Map(); // folder → its files. existsSync ignores case on macOS and would match twice.
    const has = (rel) => {
      const dir = path.dirname(abs(rel));
      if (!names.has(dir)) names.set(dir, new Set(fs.readdirSync(dir)));
      return names.get(dir).has(baseOf(rel));
    };
    for (const i of items) {
      for (const ext of ['.xmp', '.XMP']) if (has(i.from + ext)) out.push({ from: i.from + ext, to: i.to + ext });
      const k = stem(i.from);
      if (!byStem.has(k) || isOriginal(i.from)) byStem.set(k, i); // a shared sidecar belongs to the raw file
    }
    const listed = new Set(items.map((i) => i.from));
    for (const [k, i] of byStem) {
      if (!isRaw(i.from)) {
        has(i.from); // reads the folder
        for (const name of names.get(path.dirname(abs(i.from)))) {
          const raw = join(dirOf(i.from), name);
          if (isRaw(name) && stem(raw) === k && !listed.has(raw)) {
            out.push({ from: raw, to: stem(i.to) + path.extname(name) });
            for (const ext of ['.xmp', '.XMP']) if (has(raw + ext)) out.push({ from: raw + ext, to: stem(i.to) + path.extname(name) + ext });
          }
        }
      }
      for (const ext of ['.xmp', '.XMP']) {
        if (has(k + ext)) out.push({ from: k + ext, to: stem(i.to) + ext });
      }
    }
    return out;
  }

  /** Rename everything or nothing. Goes through temporary names so files can swap names safely. */
  function apply(items, originalName) {
    const bad = items.find((i) => !i.ok);
    if (bad) throw new HttpError(409, `${bad.file}: ${bad.problem}. Nothing was renamed.`);
    if (backups.busy) throw new HttpError(409, 'Glassine is still writing files. Try again when it has finished.');
    const root = photosRoot(config);
    const abs = (p) => safeResolve(root, p);
    const todo = items.filter((i) => !i.same);
    if (!todo.length) return 0;
    const files = [...todo, ...sidecars(todo, abs)];
    const own = new Set(files.map((f) => f.from.toLowerCase()));
    const clash = files.find((f) => !own.has(f.to.toLowerCase()) && fs.existsSync(abs(f.to)));
    if (clash) throw new HttpError(409, `${baseOf(clash.to)} already exists. Nothing was renamed.`);
    const done = []; // [now, before]
    const move = (a, b) => { fs.renameSync(a, b); done.push([b, a]); };
    try {
      const tag = `.glassine-${process.pid}-${Date.now()}-`;
      files.forEach((f, n) => { f.tmp = path.join(path.dirname(abs(f.from)), `${tag}${n}`); move(abs(f.from), f.tmp); });
      for (const f of files) move(f.tmp, abs(f.to));
      db.transaction(() => {
        const set = db.prepare('UPDATE scan_file SET path = ?, original_name = ? WHERE id = ?');
        for (const i of todo) set.run(`\0${i.scan_id}`, null, i.scan_id); // free the old paths first
        for (const i of todo) set.run(i.to, originalName(i), i.scan_id);
      })();
    } catch (e) {
      for (const [now, before] of done.reverse()) { try { fs.renameSync(now, before); } catch { /* report the first error */ } }
      throw new HttpError(500, `Renaming failed, so the files were put back. ${e.message}`);
    }
    return todo.length;
  }

  const nameOf = (id) => db.prepare('SELECT original_name FROM scan_file WHERE id = ?').pluck().get(id);

  app.get('/api/rolls/:id/rename', async (req) => ({
    items: plan(req.params.id),
    renamed: db.prepare('SELECT COUNT(*) FROM scan_file WHERE roll_id = ? AND original_name IS NOT NULL').pluck().get(req.params.id),
  }));

  app.post('/api/rolls/:id/rename', async (req) => {
    const items = plan(req.params.id);
    const originals = new Map(items.map((i) => [i.scan_id, nameOf(i.scan_id) || i.file]));
    return { renamed: apply(items, (i) => originals.get(i.scan_id)) };
  });

  // Put the original file names back.
  app.post('/api/rolls/:id/rename/undo', async (req) => {
    const scans = db.prepare('SELECT * FROM scan_file WHERE roll_id = ? AND original_name IS NOT NULL').all(req.params.id);
    if (!scans.length) throw badRequest('No renamed files on this roll');
    return { renamed: apply(check(scans.map((scan) => ({ scan, name: scan.original_name }))), () => null) };
  });
}
