// The photos folder: its folders and what's in them, plus Sync (rescan) and
// Import (copy a lab's scans into the photos folder and file them under a roll).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { listImages } from './fs.js';
import { buildMapping, saveMapping } from './scans.js';
import { checkFormat } from './formats.js';
import { getRoll, logEvent } from './rolls.js';
import { safeResolve, toRelative, isImage, isRaw, stemOf, pickImages, naturalCompare, photosRoot } from '../paths.js';
import { notFound, badRequest, HttpError, updateRow, eachOf } from '../util.js';
import { findPoint } from '../places.js';
import { renameFolder } from '../folders.js';
import { readFolderName } from '../foldername.js';
import { ratingKey } from '../tags.js';
import { withEdit } from './edits.js';
import { cameraSegments } from '../cameras.js';
import { nextRollCode, nowLocal, today } from '../film.js';

const MAX_DEPTH = 8;
const AT_ONCE = 4; // files copied or folders read together, so a network drive isn't waited on one by one
const hidden = (name) => name.startsWith('.') || name.startsWith('@') || name === '$RECYCLE.BIN';

/** Walk the photos folder into a tree of { name, path, images, total, dirs }. `files` gets each folder's image names. */
export async function walkLibrary(root, files = new Map()) {
  async function walk(rel, depth) {
    const abs = rel ? path.join(root, ...rel.split('/')) : root;
    let entries = [];
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); } catch { /* unreadable: show as empty */ }
    const node = { name: rel ? rel.split('/').pop() : path.basename(root), path: rel, images: 0, total: 0, dirs: [] };
    const subdirs = [], names = [];
    for (const e of entries) {
      if (hidden(e.name)) continue;
      if (e.isFile() && isImage(e.name)) names.push(e.name);
      else if (e.isDirectory() && depth < MAX_DEPTH) subdirs.push(e.name);
    }
    files.set(rel, pickImages(names));
    node.images = files.get(rel).length;
    subdirs.sort(naturalCompare);
    // Only the top two levels branch out, which keeps the number of folders being read small.
    await eachOf(subdirs, depth < 2 ? AT_ONCE : 1, async (d, i) => { node.dirs[i] = await walk(rel ? `${rel}/${d}` : d, depth + 1); });
    node.total = node.images + node.dirs.reduce((n, d) => n + d.total, 0);
    return node;
  }
  return walk('', 0);
}

const exists = (abs) => fsp.access(abs).then(() => true, () => false);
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
  // One walk finds every file. Asking the disk about each scan in turn is slow on a NAS and freezes the app.
  const onDisk = new Map();
  const tree = await walkLibrary(root, onDisk);
  const present = new Set();
  for (const [dir, names] of onDisk) for (const n of names) present.add(dir ? `${dir}/${n}` : n);
  const added = [];
  const missingFolders = [];
  const rolls = db.prepare("SELECT * FROM film_roll WHERE folder IS NOT NULL AND folder != ''").all();
  for (const roll of rolls) {
    let files;
    try { files = onDisk.get(roll.folder)?.map((name) => ({ name, path: `${roll.folder}/${name}` })) ?? await listImages(root, roll.folder); }
    catch { missingFolders.push({ roll_id: roll.id, code: roll.code, folder: roll.folder }); continue; }
    const known = new Set(db.prepare('SELECT path FROM scan_file WHERE path IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(files.map((f) => f.path))).map((r) => r.path));
    // A JPEG or TIFF made from a raw scan belongs to the raw file's frame.
    const scans = db.prepare('SELECT sf.id, sf.path, f.number FROM scan_file sf LEFT JOIN frame f ON f.id = sf.frame_id WHERE sf.roll_id = ?').all(roll.id);
    const raws = new Map(scans.filter((s) => isRaw(s.path)).map((s) => [stemOf(s.path).toLowerCase(), s]));
    // Raw files that turn up beside a roll's finished scans aren't more frames.
    if (scans.some((s) => !isRaw(s.path))) files = files.filter((f) => !isRaw(f.path) || known.has(f.path));
    if (files.every((f) => known.has(f.path))) continue;
    const offset = currentOffset(db, roll, files);
    const frames = db.prepare('SELECT id, number FROM frame WHERE roll_id = ?').all(roll.id);
    const from = (f) => (known.has(f.path) ? null : raws.get(stemOf(f.path).toLowerCase()));
    const overrides = Object.fromEntries(files.filter((f) => from(f)?.number != null).map((f) => [f.path, from(f).number]));
    const mapping = buildMapping(files, frames, { offset, overrides }).filter((m) => !known.has(m.path));
    const r = saveMapping(db, roll, null, mapping, {});
    for (const f of files) if (from(f)) db.prepare("UPDATE scan_file SET kind = 'raw_scan' WHERE id = ?").run(from(f).id);
    if (r.saved) added.push({ roll_id: roll.id, code: roll.code, count: r.saved, frames_created: r.frames_created });
  }

  const missing = [];
  for (const s of db.prepare(`SELECT sf.id, sf.path, sf.roll_id, r.code FROM scan_file sf
    JOIN film_roll r ON r.id = sf.roll_id ORDER BY sf.path`).all()) {
    if (!present.has(s.path) && !(await exists(safeResolve(root, s.path)))) missing.push({ scan_id: s.id, path: s.path, roll_id: s.roll_id, code: s.code });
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
  for (const [dir, list] of groups) {
    const keep = new Set(pickImages(list.map((e) => e.rel.split('/').pop())));
    groups.set(dir, list.filter((e) => keep.has(e.rel.split('/').pop())));
  }
  entries = [...groups.values()].flat();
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
async function copyImages(src, source, folder, destAbs, onCopied) {
  const list = src.entries.filter((e) => (e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '') === folder);
  if (!list.length) throw badRequest('No images in the chosen folder');
  await fsp.mkdir(destAbs, { recursive: true });
  let copied = 0;
  await eachOf(list.sort((a, b) => naturalCompare(a.rel, b.rel)), AT_ONCE, async (e) => {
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
      await fsp.copyFile(path.join(source, ...e.rel.split('/')), out, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE); // instant when both are on the same Mac disk
    }
    copied++;
    onCopied?.();
  });
  return copied;
}

/** The name the lab or the person gave the folder, minus anything a disk won't take. */
const folderNameFrom = (source) => path.basename(source).replace(/\.zip$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^[.@\s]+|[.\s]+$/g, '').slice(0, 120) || 'Import';

/** A free folder for a copy, keeping the source's own name: `into` or YYYY, then the name, with -2, -3… if taken. */
async function destinationFor(root, into, year, name) {
  const base = [into ?? year, name].filter(Boolean).join('/');
  let rel = base, n = 2;
  while (await exists(safeResolve(root, rel))) rel = `${base}-${n++}`;
  return rel;
}

const NEW_ROLL_FIELDS = ['stock_id', 'format', 'exposures', 'camera_id', 'lens_id', 'shot_iso', 'loaded_on', 'finished_on',
  'lab', 'dev_notes', 'returned_on', 'location', 'lat', 'lng', 'scanned_by', 'scan_setup', 'notes'];

/** Create a roll for scans that arrived without one (lab scans of a roll that was never logged). */
function createRoll(db, b) {
  const stock = db.prepare('SELECT * FROM film_stock WHERE id = ?').get(b.stock_id);
  if (!stock) throw badRequest('Choose the film stock');
  if (!b.format) throw badRequest('Choose the format');
  checkFormat(db, b.format);
  if (b.camera_id && !db.prepare('SELECT 1 FROM camera WHERE id = ?').get(b.camera_id)) throw badRequest('unknown camera');
  const fields = {};
  for (const k of NEW_ROLL_FIELDS) if (b[k] !== undefined && b[k] !== '') fields[k] = b[k];
  if (fields.location && fields.lat == null) { const at = findPoint(db, fields.location); fields.lat = at?.lat ?? null; fields.lng = at?.lng ?? null; }
  fields.shot_iso ??= stock.box_iso;
  fields.returned_on ??= today();
  const year = /^(19|20)\d\d$/.test(b.year) ? String(b.year) : String(fields.loaded_on || fields.returned_on).slice(0, 4);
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
    if (!src.entries.length) throw badRequest('No JPEG, TIFF, DNG or raw images found there');
    if (!src.folders.some((f) => f.folder === (b.folder ?? src.folders[0].folder))) throw badRequest('Unknown folder in the import');
    const resolved = path.resolve(b.source), rootAbs = path.resolve(root);
    if (!src.zip && (resolved === rootAbs || resolved.startsWith(rootAbs + path.sep))) {
      throw badRequest('That folder is already in your photos folder. Find it in Folders on the Rolls page and use "Add to a roll" instead.');
    }
  } catch (e) { src.zip?.close(); throw e; }
  return { src, inPlace: null };
}

export default async function libraryRoutes(app, { db, config, backups, activity, previews }) {
  let cache = null; // last sync result for this photos folder

  const rollsByFolder = () => new Map(db.prepare(`SELECT r.id, r.code, r.folder, r.status, s.manufacturer || ' ' || s.name AS stock, s.name AS stock_name
    FROM film_roll r JOIN film_stock s ON s.id = r.stock_id WHERE r.folder IS NOT NULL AND r.folder != ''`).all()
    .map((r) => [r.folder, r]));

  const respond = (c) => ({ ...c, rolls: Object.fromEntries(rollsByFolder()) });

  let latest = null; // the sync started last, while it runs
  function sync() {
    const root = photosRoot(config);
    const run = syncLibrary(db, root).then((r) => {
      const c = { root, ...r };
      if (latest === run) cache = c; // an earlier one may have missed what was imported since
      return c;
    }).finally(() => { if (latest === run) latest = null; });
    latest = run;
    return run;
  }
  /** After an import: checking a big library can take a while, so only the Rolls page's folders wait for it. */
  function syncSoon() {
    if (!cache) return;
    cache = null;
    sync().catch((e) => app.log.warn(e));
  }

  // The folder tree as of the last sync (syncs on first use, or if the photos folder changed).
  app.get('/api/library', async () => {
    const root = photosRoot(config);
    if (cache?.root === root) return respond(cache);
    const c = latest && await latest;
    return respond(c?.root === root ? c : await sync());
  });

  app.post('/api/library/sync', async () => activity.run('Checking the photos folder', null, async () => respond(await sync()), () => 'Your folders are up to date'));

  // Images in one folder, with what the catalogue knows about each.
  app.get('/api/library/folder', async (req) => {
    const root = photosRoot(config);
    const rel = toRelative(root, String(req.query.path || ''));
    const files = await listImages(root, rel);
    const scans = new Map(db.prepare(`SELECT sf.id, sf.path, sf.kind, sf.roll_id, sf.frame_id, sf.exif_written_at,
        f.number AS frame_number, f.lens_id, f.location, f.lat, f.lng, f.place_point, f.filter, f.aperture, f.shutter, f.notes, f.taken_at, f.rating, f.flag, sf.rating_written, sf.original_name, l.name AS lens_name, e.edit
      FROM scan_file sf LEFT JOIN frame f ON f.id = sf.frame_id LEFT JOIN lens l ON l.id = f.lens_id LEFT JOIN scan_edit e ON e.scan_id = sf.id
      WHERE sf.path IN (SELECT value FROM json_each(?))`).all(JSON.stringify(files.map((f) => f.path)))
      .map((s) => [s.path, { ...withEdit(s), rating_pending: ratingKey(s) !== null && ratingKey(s) !== s.rating_written }]));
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
    if (!src.entries.length) throw badRequest('No JPEG, TIFF, DNG or raw images found there');
    return { kind: src.kind, name: src.name, folders: src.folders };
  });

  /**
   * Import scans and file them under a roll.
   *  - source (absolute folder or .zip) + folder (subfolder inside it): copied into the photos folder;
   *  - or in_place (a folder already inside the photos folder): linked where it is.
   *  - into: the library folder to copy into (default: one per year).
   *  - roll_id (existing roll) or new_roll ({ stock_id, format, camera_id, lab, scanned_by, ... }).
   */
  async function importOne(root, b, onCopied) {
    let rollId = b.roll_id ? Number(b.roll_id) : null;
    const existing = rollId && db.prepare('SELECT * FROM film_roll WHERE id = ?').get(rollId);
    if (rollId && !existing) throw notFound('Roll not found');
    if (!rollId && !b.new_roll) throw badRequest('Choose a roll, or create a new one');

    // Validate the source before creating anything.
    const { src, inPlace } = await openImportSource(db, root, b, rollId);
    let createdDir = null;
    try {
      let folder = inPlace, copied = null;
      if (inPlace == null) {
        const from = existing || b.new_roll;
        const year = from.year || String(from.loaded_on || from.purchased_on || from.returned_on || today()).slice(0, 4);
        const inside = b.into != null ? toRelative(root, String(b.into)) : null;
        folder = await destinationFor(root, inside, year, folderNameFrom(b.name || b.source));
        createdDir = safeResolve(root, folder);
        copied = await copyImages(src, b.source, b.folder ?? src.folders[0].folder, createdDir, onCopied);
      }
      const files = await listImages(root, folder);
      const result = db.transaction(() => {
        rollId ??= createRoll(db, b.new_roll);
        const updates = {};
        for (const k of ['lab', 'scanned_by', 'location', 'scan_setup']) if (b[k]) updates[k] = b[k];
        if (b.location) { const at = b.lat != null ? b : findPoint(db, b.location); updates.lat = at?.lat ?? null; updates.lng = at?.lng ?? null; }
        updateRow(db, 'film_roll', rollId, updates);
        const roll = db.prepare('SELECT * FROM film_roll WHERE id = ?').get(rollId);
        const frames = db.prepare('SELECT id, number FROM frame WHERE roll_id = ?').all(rollId);
        return saveMapping(db, roll, folder, buildMapping(files, frames, { offset: Number(b.offset || 0) }), {
          mark_scanned: b.mark_scanned !== false,
          note: copied ? `${copied} scans imported from ${src.name}` : `${files.length} scans added from the library`,
        });
      })();
      return { roll: getRoll(db, rollId), folder, copied: copied ?? 0, files, ...result };
    } catch (e) {
      // Undo what this import made: only ever a folder it created itself.
      if (createdDir) await fsp.rm(createdDir, { recursive: true, force: true }).catch(() => {});
      throw e;
    } finally {
      src?.zip?.close();
    }
  }

  app.post('/api/library/import', async (req, reply) => {
    const root = photosRoot(config);
    const b = req.body || {};
    backups.busy++; // renaming a folder or restoring a backup has to wait until the copy is done
    try {
      const { files, ...r } = await activity.run('Importing scans', null, async (job) => {
        const done = await importOne(root, b, () => job.step());
        syncSoon();
        return done;
      }, (x) => `Imported ${x.saved} scan${x.saved === 1 ? '' : 's'} to ${x.roll.code}`);
      previews.prepare(files.map((f) => f.path)).catch((e) => app.log.warn(e));
      reply.code(201);
      return r;
    } finally { backups.busy--; }
  });

  /* ---------- Many folders at once ---------- */

  /** What the library knows, for reading folder names. */
  const known = () => ({
    stocks: db.prepare('SELECT s.*, (SELECT COUNT(*) FROM film_roll WHERE stock_id = s.id) AS rolls FROM film_stock s').all(),
    cameras: db.prepare('SELECT * FROM camera').all(),
    labs: db.prepare(`SELECT DISTINCT lab FROM film_roll WHERE lab <> '' AND lab <> 'home' UNION SELECT DISTINCT scanned_by FROM film_roll WHERE scanned_by <> ''`).pluck().all(),
    rolls: db.prepare("SELECT id, code FROM film_roll WHERE code <> '' AND status <> 'in_stock' AND (folder IS NULL OR folder = '')").all(),
  });

  /** One entry per roll: a folder with images, or one whose images are in JPEG/ and TIFF/ subfolders. */
  function foldersIn(src) {
    const groups = new Map();
    for (const f of src.folders) {
      const top = f.folder.split('/')[0];
      const best = groups.get(top);
      if (!best) groups.set(top, { name: top || src.name, folder: f.folder, images: f.count, others: 0 });
      else best.others++;
    }
    return [...groups.values()];
  }

  /** What a folder's name says. The folder's own name first; `names` after it fill in what it doesn't say. */
  function guessFrom(names, k = known()) {
    let guess = {};
    for (const n of names) {
      const more = readFolderName(n, k);
      if (guess.stock_id || guess.stock_text) for (const x of ['stock_id', 'stock_sure', 'stock_text']) delete more[x];
      if (guess.camera_id || guess.camera_text) for (const x of ['camera_id', 'camera_text']) delete more[x];
      guess = { ...more, ...guess };
    }
    guess.format ??= k.cameras.find((c) => c.id === guess.camera_id)?.format ?? '35mm';
    return guess;
  }

  app.get('/api/library/read-name', async (req) => guessFrom(String(req.query.path || '').replace(/\.zip$/i, '').split(/[/\\]/).filter(Boolean).slice(-3).reverse()));

  // The folders that could be imported, with what their names say about the roll in each.
  app.post('/api/library/bulk/preview', async (req) => {
    const root = photosRoot(config);
    const k = known();
    let list;
    if (req.body?.source) {
      const src = await readSource(req.body.source);
      src.zip?.close();
      list = foldersIn(src).map((f) => ({ ...f, names: f.folder.split('/').filter(Boolean).reverse().concat(f.folder ? [] : [src.name]) }));
    } else {
      const c = cache?.root === root ? cache : await sync();
      list = c.unlinked.map((u) => ({ path: u.path, name: u.path.split('/').pop() || c.tree.name, images: u.images, names: u.path.split('/').reverse() }));
    }
    const items = list.map(({ names, ...item }) => {
      return { ...item, guess: guessFrom(names, k) };
    }).sort((a, b) => naturalCompare(a.path ?? a.name, b.path ?? b.name));
    return { items };
  });

  // Imports in the background; the status bar shows how far it is, and its result lists what failed.
  let bulk = false;
  app.post('/api/library/bulk', async (req, reply) => {
    const root = photosRoot(config);
    const { items, source, into } = req.body || {};
    if (!Array.isArray(items) || !items.length) throw badRequest('Choose at least one folder');
    if (bulk) throw new HttpError(409, 'Another import is still running. Wait for it to finish.');
    if (items.some((i) => !i.roll_id && !i.new_roll?.stock_id)) throw badRequest('Choose the film for every folder first');
    bulk = true;
    backups.busy++;
    const job = activity.start(items.length === 1 ? 'Importing 1 folder' : `Importing ${items.length} folders`, items.reduce((n, i) => n + (Number(i.images) || 1), 0));
    const work = async () => {
      const ok = [], failed = [], paths = [];
      let upTo = 0;
      for (const { path: inPlace, folder, name, images, ...item } of items) {
        job.set({ detail: name });
        try {
          const r = await importOne(root, { ...item, ...(source ? { source, folder, name, into } : { in_place: inPlace }) }, () => job.step());
          ok.push({ roll_id: r.roll.id, code: r.roll.code, folder: r.folder, scans: r.saved });
          paths.push(...r.files.map((f) => f.path));
        } catch (e) { failed.push({ name, error: e.message }); }
        upTo += Number(images) || 1;
        job.set({ done: upTo });
        await new Promise((f) => setImmediate(f)); // let the rest of the app have a turn
      }
      job.set({ detail: 'Refreshing your folders' });
      await sync();
      const text = `Imported ${ok.length} folder${ok.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} couldn't be imported` : ''}`;
      if (ok.length) job.finish(text, { ok, failed }); else job.fail(text, { ok, failed });
      return paths;
    };
    work().then((paths) => { previews.prepare(paths).catch((e) => app.log.warn(e)); }, (e) => { app.log.error(e); job.fail(e.message); })
      .finally(() => { bulk = false; backups.busy--; });
    reply.code(202);
    return { id: job.id };
  });

  // Remove catalogue rows for files that are no longer on disk. Never touches files.
  app.post('/api/library/forget-missing', async (req) => {
    const root = photosRoot(config);
    const ids = (req.body?.scan_ids || []).map(Number);
    const del = db.prepare('DELETE FROM scan_file WHERE id = ?');
    let removed = 0;
    for (const id of ids) {
      const s = db.prepare('SELECT path FROM scan_file WHERE id = ?').get(id);
      if (s && !(await exists(safeResolve(root, s.path)))) removed += del.run(id).changes;
    }
    if (cache) await sync();
    return { removed };
  });

  // Rename a folder on disk; its roll and scans stay linked.
  app.post('/api/library/rename-folder', async (req) => {
    if (backups.busy) throw new HttpError(409, 'Glassine is still writing files. Try again when it has finished.');
    const r = renameFolder(db, photosRoot(config), String(req.body?.path || ''), req.body?.name);
    return { ...r, library: respond(await sync()) };
  });
}
