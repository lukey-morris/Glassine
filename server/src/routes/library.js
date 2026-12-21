// Library: a Lightroom-style view of the photos folder, plus Sync (rescan) and
// Import (copy a lab's scans into the photos folder and file them under a roll).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { listImages } from './fs.js';
import { buildMapping, saveMapping } from './scans.js';
import { getRoll, logEvent } from './rolls.js';
import { safeResolve, toRelative, isImage, naturalCompare, photosRoot } from '../paths.js';
import { notFound, badRequest, HttpError } from '../util.js';
import { ratingKey } from '../tags.js';
import { cameraSegments } from '../cameras.js';
import { nextRollCode, nowLocal, today } from '../film.js';

const MAX_DEPTH = 8;
const hidden = (name) => name.startsWith('.') || name.startsWith('@') || name === '$RECYCLE.BIN';

/** Walk the photos folder into a tree of { name, path, images, total, dirs }. */
export async function walkLibrary(root) {
  async function walk(rel, depth) {
    const abs = rel ? path.join(root, ...rel.split('/')) : root;
    let entries = [];
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); } catch { /* unreadable: show as empty */ }
    const node = { name: rel ? rel.split('/').pop() : path.basename(root), path: rel, images: 0, total: 0, dirs: [] };
    const subdirs = [];
    for (const e of entries) {
      if (hidden(e.name)) continue;
      if (e.isFile() && isImage(e.name)) node.images++;
      else if (e.isDirectory() && depth < MAX_DEPTH) subdirs.push(e.name);
    }
    subdirs.sort(naturalCompare);
    for (const d of subdirs) node.dirs.push(await walk(rel ? `${rel}/${d}` : d, depth + 1));
    node.total = node.images + node.dirs.reduce((n, d) => n + d.total, 0);
    return node;
  }
  return walk('', 0);
}

const flatten = (node, out = []) => { out.push(node); node.dirs.forEach((d) => flatten(d, out)); return out; };

/** Offset that the roll's existing scans were matched with (most common), so new files follow suit. */
function currentOffset(db, roll, files) {
  const scans = new Map(db.prepare(`SELECT sf.path, f.number FROM scan_file sf JOIN frame f ON f.id = sf.frame_id
    WHERE sf.roll_id = ?`).all(roll.id).map((r) => [r.path, r.number]));
  const votes = new Map();
  files.forEach((f, i) => {
    const n = scans.get(f.path);
    if (n != null) votes.set(n - (i + 1), (votes.get(n - (i + 1)) || 0) + 1);
  });
  let best = 0, max = 0;
  for (const [o, c] of votes) if (c > max) { best = o; max = c; }
  return best;
}

/** Find new scans in every linked roll folder and catalogue them; report files that have gone. */
export async function syncLibrary(db, root) {
  const tree = await walkLibrary(root);
  const added = [];
  const missingFolders = [];
  const rolls = db.prepare("SELECT * FROM film_roll WHERE folder IS NOT NULL AND folder != ''").all();
  for (const roll of rolls) {
    let files;
    try { files = await listImages(root, roll.folder); }
    catch { missingFolders.push({ roll_id: roll.id, code: roll.code, folder: roll.folder }); continue; }
    const known = new Set(db.prepare('SELECT path FROM scan_file WHERE path IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(files.map((f) => f.path))).map((r) => r.path));
    if (files.every((f) => known.has(f.path))) continue;
    const offset = currentOffset(db, roll, files);
    const frames = db.prepare('SELECT id, number FROM frame WHERE roll_id = ?').all(roll.id);
    const mapping = buildMapping(files, frames, { offset }).filter((m) => !known.has(m.path));
    const r = saveMapping(db, roll, null, mapping, {});
    if (r.saved) added.push({ roll_id: roll.id, code: roll.code, count: r.saved, frames_created: r.frames_created });
  }

  const missing = [];
  for (const s of db.prepare(`SELECT sf.id, sf.path, sf.roll_id, r.code FROM scan_file sf
    JOIN film_roll r ON r.id = sf.roll_id ORDER BY sf.path`).all()) {
    if (!fs.existsSync(safeResolve(root, s.path))) missing.push({ scan_id: s.id, path: s.path, roll_id: s.roll_id, code: s.code });
  }

  const linked = rolls.map((r) => r.folder);
  const unlinked = flatten(tree).filter((n) => n.images > 0
    && !linked.some((f) => n.path === f || n.path.startsWith(f + '/')))
    .map((n) => ({ path: n.path, images: n.images }));

  return { synced_at: nowLocal(), tree, added, missing, missing_folders: missingFolders, unlinked };
}

/* ---------- Import sources: a folder or a .zip anywhere on this computer ---------- */

const isZip = (p) => /\.zip$/i.test(p);
const zipOpen = (file) => new Promise((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (e, z) => (e ? rej(e) : res(z))));

async function zipEntries(file) {
  const zip = await zipOpen(file);
  const out = [];
  await new Promise((res, rej) => {
    zip.on('entry', (e) => {
      const name = e.fileName.split('/').pop();
      // Skip folders, macOS resource forks and hidden files.
      if (!/\/$/.test(e.fileName) && !e.fileName.startsWith('__MACOSX/') && !hidden(name) && isImage(name)) {
        out.push({ rel: e.fileName, size: e.uncompressedSize, entry: e });
      }
      zip.readEntry();
    });
    zip.on('end', res);
    zip.on('error', rej);
    zip.readEntry();
  });
  return { zip, entries: out };
}

async function dirEntries(dir) {
  const out = [];
  async function walk(rel, depth) {
    let entries;
    try { entries = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (hidden(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && isImage(e.name)) out.push({ rel: r, size: (await fsp.stat(path.join(dir, r))).size });
      else if (e.isDirectory() && depth < 4) await walk(r, depth + 1);
    }
  }
  await walk('', 0);
  return out;
}

/** Images in a source, grouped by the subfolder they sit in (labs often send JPEG/ and TIFF/). */
async function readSource(source) {
  if (typeof source !== 'string' || !path.isAbsolute(source)) throw badRequest('Choose a folder or .zip file to import');
  let st;
  try { st = await fsp.stat(source); } catch { throw notFound('That folder or file no longer exists'); }
  let entries, zip = null;
  if (st.isDirectory()) entries = await dirEntries(source);
  else if (isZip(source)) ({ zip, entries } = await zipEntries(source).catch((e) => { throw badRequest(`Can't read the zip: ${e.message}`); }));
  else throw badRequest('Choose a folder or a .zip file');
  const groups = new Map();
  for (const e of entries) {
    const dir = e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(e);
  }
  const folders = [...groups].map(([dir, list]) => ({
    folder: dir,
    count: list.length,
    bytes: list.reduce((n, e) => n + e.size, 0),
    samples: list.map((e) => e.rel.split('/').pop()).sort(naturalCompare).slice(0, 4),
    types: [...new Set(list.map((e) => path.extname(e.rel).slice(1).toUpperCase()))],
  })).sort((a, b) => b.count - a.count || naturalCompare(a.folder, b.folder));
  return { kind: zip ? 'zip' : 'folder', name: path.basename(source), folders, entries, zip };
}

const readStream = (zip, entry) => new Promise((res, rej) => zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s))));

/** Copy one subfolder's images flat into dest. Never overwrites anything. */
async function copyImages(src, source, folder, destAbs) {
  const list = src.entries.filter((e) => (e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '') === folder);
  if (!list.length) throw badRequest('No images in the chosen folder');
  await fsp.mkdir(destAbs, { recursive: true });
  const copied = [];
  for (const e of list.sort((a, b) => naturalCompare(a.rel, b.rel))) {
    const name = e.rel.split('/').pop();
    const out = path.join(destAbs, name);
    if (src.zip) {
      const input = await readStream(src.zip, e.entry);
      await new Promise((res, rej) => {
        const w = fs.createWriteStream(out, { flags: 'wx' });
        input.on('error', rej); w.on('error', rej); w.on('finish', res);
        input.pipe(w);
      });
    } else {
      await fsp.copyFile(path.join(source, ...e.rel.split('/')), out, fs.constants.COPYFILE_EXCL);
    }
    copied.push(name);
  }
  return copied;
}

const slug = (s) => String(s || '').normalize('NFKD').replace(/[^\w-]+/g, '').slice(0, 40);

/** A free folder name inside the photos folder: YYYY/CODE_Stock, with -2, -3… if taken. */
function destinationFor(root, roll) {
  const year = String(roll.loaded_on || roll.purchased_on || today()).slice(0, 4);
  const base = `${year}/${[roll.code, slug(roll.stock_name)].filter(Boolean).join('_') || 'Import'}`;
  let rel = base, n = 2;
  while (fs.existsSync(safeResolve(root, rel))) rel = `${base}-${n++}`;
  return rel;
}

const NEW_ROLL_FIELDS = ['stock_id', 'format', 'exposures', 'camera_id', 'lens_id', 'shot_iso', 'loaded_on', 'finished_on',
  'lab', 'dev_notes', 'returned_on', 'location', 'lat', 'lng', 'scanned_by', 'scan_setup', 'notes'];

/** Create a roll for scans that arrived without one (lab scans of a roll that was never logged). */
function createRoll(db, b) {
  const stock = db.prepare('SELECT * FROM film_stock WHERE id = ?').get(b.stock_id);
  if (!stock) throw badRequest('Choose the film stock');
  if (!b.format) throw badRequest('Choose the format');
  if (b.camera_id && !db.prepare('SELECT 1 FROM camera WHERE id = ?').get(b.camera_id)) throw badRequest('unknown camera');
  const fields = {};
  for (const k of NEW_ROLL_FIELDS) if (b[k] !== undefined && b[k] !== '') fields[k] = b[k];
  fields.shot_iso ??= stock.box_iso;
  fields.returned_on ??= today();
  const year = String(fields.loaded_on || fields.returned_on).slice(0, 4);
  fields.code = nextRollCode(db, year);
  fields.status = 'developed';
  const keys = Object.keys(fields);
  const id = db.prepare(`INSERT INTO film_roll (${keys.join(', ')}) VALUES (${keys.map((k) => '@' + k).join(', ')})`)
    .run(fields).lastInsertRowid;
  logEvent(db, id, null, 'developed', 'created by import');
  return id;
}

/** Check an import's source: a folder already in the library (in_place), or a folder/.zip elsewhere. */
async function openImportSource(db, root, b, rollId) {
  if (b.in_place != null) {
    const inPlace = toRelative(root, String(b.in_place));
    const files = await listImages(root, inPlace);
    if (!files.length) throw badRequest('That folder has no images');
    const taken = db.prepare('SELECT COUNT(*) FROM scan_file WHERE path IN (SELECT value FROM json_each(?)) AND roll_id != ?')
      .pluck().get(JSON.stringify(files.map((f) => f.path)), rollId ?? -1);
    if (taken) throw new HttpError(409, `${taken} of these images already belong to another roll`);
    return { src: null, inPlace };
  }
  const src = await readSource(b.source);
  try {
    if (!src.entries.length) throw badRequest('No JPEG, TIFF or DNG images found there');
    if (!src.folders.some((f) => f.folder === (b.folder ?? src.folders[0].folder))) throw badRequest('Unknown folder in the import');
    const resolved = path.resolve(b.source), rootAbs = path.resolve(root);
    if (!src.zip && (resolved === rootAbs || resolved.startsWith(rootAbs + path.sep))) {
      throw badRequest('That folder is already in your photos folder. Open it in the Library and use "Add to a roll" instead.');
    }
  } catch (e) { src.zip?.close(); throw e; }
  return { src, inPlace: null };
}

export default async function libraryRoutes(app, { db, config }) {
  let cache = null; // last sync result for this photos folder

  const rollsByFolder = () => new Map(db.prepare(`SELECT r.id, r.code, r.folder, r.status, s.manufacturer || ' ' || s.name AS stock, s.name AS stock_name
    FROM film_roll r JOIN film_stock s ON s.id = r.stock_id WHERE r.folder IS NOT NULL AND r.folder != ''`).all()
    .map((r) => [r.folder, r]));

  const respond = (c) => ({ ...c, rolls: Object.fromEntries(rollsByFolder()) });

  async function sync() {
    const root = photosRoot(config);
    cache = { root, ...(await syncLibrary(db, root)) };
    return cache;
  }

  // The folder tree as of the last sync (syncs on first use, or if the photos folder changed).
  app.get('/api/library', async () => {
    const root = photosRoot(config);
    if (!cache || cache.root !== root) await sync();
    return respond(cache);
  });

  app.post('/api/library/sync', async () => respond(await sync()));

  // Images in one folder, with what the catalogue knows about each.
  app.get('/api/library/folder', async (req) => {
    const root = photosRoot(config);
    const rel = toRelative(root, String(req.query.path || ''));
    const files = await listImages(root, rel);
    const scans = new Map(db.prepare(`SELECT sf.id, sf.path, sf.kind, sf.roll_id, sf.frame_id, sf.exif_written_at,
        f.number AS frame_number, f.lens_id, f.location, f.filter, f.aperture, f.shutter, f.notes, f.taken_at, f.rating, f.flag, sf.rating_written, sf.original_name, l.name AS lens_name
      FROM scan_file sf LEFT JOIN frame f ON f.id = sf.frame_id LEFT JOIN lens l ON l.id = f.lens_id
      WHERE sf.path IN (SELECT value FROM json_each(?))`).all(JSON.stringify(files.map((f) => f.path)))
      .map((s) => [s.path, { ...s, rating_pending: ratingKey(s) !== null && ratingKey(s) !== s.rating_written }]));
    const images = files.map((f) => ({ ...f, scan: scans.get(f.path) || null }));
    const rollIds = [...new Set(images.map((i) => i.scan?.roll_id).filter(Boolean))];
    const linked = rollsByFolder().get(rel);
    if (linked && !rollIds.includes(linked.id)) rollIds.unshift(linked.id);
    const prefix = rel ? rel + '/' : '';
    const missing = db.prepare(`SELECT id, path, roll_id FROM scan_file WHERE path LIKE ? ESCAPE '\\' AND path NOT LIKE ? ESCAPE '\\'`)
      .all(prefix.replace(/[\\%_]/g, (c) => '\\' + c) + '%', prefix.replace(/[\\%_]/g, (c) => '\\' + c) + '%/%')
      .filter((s) => !scans.has(s.path) && !fs.existsSync(safeResolve(root, s.path)));
    return { path: rel, images, missing, rolls: rollIds.map((id) => ({ ...getRoll(db, id), cameras: cameraSegments(db, id) })) };
  });

  // What's in a folder or zip the lab sent, before anything is copied.
  app.post('/api/library/import/preview', async (req) => {
    const src = await readSource(req.body?.source);
    src.zip?.close();
    if (!src.entries.length) throw badRequest('No JPEG, TIFF or DNG images found there');
    return { kind: src.kind, name: src.name, folders: src.folders };
  });

  /**
   * Import scans and file them under a roll.
   *  - source (absolute folder or .zip) + folder (subfolder inside it): copied into the photos folder;
   *  - or in_place (a folder already inside the photos folder): linked where it is.
   *  - roll_id (existing roll) or new_roll ({ stock_id, format, camera_id, lab, scanned_by, ... }).
   */
  app.post('/api/library/import', async (req, reply) => {
    const root = photosRoot(config);
    const b = req.body || {};
    let rollId = b.roll_id ? Number(b.roll_id) : null;
    if (rollId) {
      const r = db.prepare('SELECT folder FROM film_roll WHERE id = ?').get(rollId);
      if (!r) throw notFound('Roll not found');
    } else if (!b.new_roll) throw badRequest('Choose a roll, or create a new one');

    // Validate the source before creating anything.
    const { src, inPlace } = await openImportSource(db, root, b, rollId);

    let createdRoll = null, createdDir = null;
    try {
      if (!rollId) rollId = createdRoll = db.transaction(() => createRoll(db, b.new_roll))();
      let roll = getRoll(db, rollId);
      const updates = {};
      for (const k of ['lab', 'scanned_by', 'location', 'scan_setup']) if (b[k]) updates[k] = b[k];
      if (b.location) { updates.lat = b.lat ?? null; updates.lng = b.lng ?? null; }

      let folder, copied = null;
      if (inPlace != null) folder = inPlace;
      else {
        folder = destinationFor(root, roll);
        createdDir = safeResolve(root, folder);
        copied = await copyImages(src, b.source, b.folder ?? src.folders[0].folder, safeResolve(root, folder));
      }
      if (Object.keys(updates).length) {
        db.prepare(`UPDATE film_roll SET ${Object.keys(updates).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...updates, id: roll.id });
      }
      roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(roll.id);
      const files = await listImages(root, folder);
      const frames = db.prepare('SELECT id, number FROM frame WHERE roll_id = ?').all(roll.id);
      const mapping = buildMapping(files, frames, { offset: Number(b.offset || 0) });
      const result = saveMapping(db, roll, folder, mapping, {
        mark_scanned: b.mark_scanned !== false,
        note: copied ? `${copied.length} scans imported from ${src.name}` : `${files.length} scans added from the library`,
      });
      if (cache) await sync();
      reply.code(201);
      return { roll: getRoll(db, roll.id), folder, copied: copied?.length ?? 0, ...result };
    } catch (e) {
      // Undo what this import made: the folder it created (never an existing one) and a new roll.
      if (createdDir) await fsp.rm(createdDir, { recursive: true, force: true }).catch(() => {});
      if (createdRoll) db.prepare('DELETE FROM film_roll WHERE id = ?').run(createdRoll);
      throw e;
    } finally {
      src?.zip?.close();
    }
  });

  // Remove catalogue rows for files that are no longer on disk. Never touches files.
  app.post('/api/library/forget-missing', async (req) => {
    const root = photosRoot(config);
    const ids = (req.body?.scan_ids || []).map(Number);
    const del = db.prepare('DELETE FROM scan_file WHERE id = ?');
    let removed = 0;
    for (const id of ids) {
      const s = db.prepare('SELECT path FROM scan_file WHERE id = ?').get(id);
      if (s && !fs.existsSync(safeResolve(root, s.path))) removed += del.run(id).changes;
    }
    if (cache) await sync();
    return { removed };
  });
}
