// Renaming a folder inside the photos folder: on disk and in the catalogue together.
import fs from 'node:fs';
import path from 'node:path';
import { safeResolve, toRelative } from './paths.js';
import { badRequest, notFound, HttpError } from './util.js';

const LOG = 'folder_renames'; // every rename so far, so restoring an older backup can catch up with the disk
const plain = (s) => s.normalize('NFC').toLowerCase(); // macOS and Windows folders ignore case
export const folderLog = (db) => JSON.parse(db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(LOG) || '[]');
const saveLog = (db, log) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(LOG, JSON.stringify(log));

/** Point everything the catalogue knows inside `from` at `to`. */
function moveRecords(db, from, to) {
  for (const [table, col, how] of [['film_roll', 'folder', ''], ['scan_file', 'path', ''], ['original_exif_archive', 'path', 'OR REPLACE']]) {
    db.prepare(`UPDATE ${how} ${table} SET ${col} = @to || substr(${col}, length(@from) + 1)
      WHERE ${col} = @from OR substr(${col}, 1, length(@from) + 1) = @from || '/'`).run({ from, to });
  }
}

/** After restoring a backup: repeat the renames made since it, which are already done on disk. */
export function replayRenames(db, log) {
  for (const r of log.slice(folderLog(db).length)) moveRecords(db, r.from, r.to);
  if (log.length) saveLog(db, log);
}

function checkName(name) {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('Type a name for the folder');
  const n = name.trim();
  if (/[/\\:\x00-\x1f]/.test(n) || (process.platform === 'win32' && /[*?"<>|]|\.$/.test(n))) throw badRequest("A folder name can't have / \\ or : in it");
  if (/^[.@]/.test(n)) throw badRequest("Start the name with a letter or number. Folders starting with . or @ are hidden from the Library.");
  if (Buffer.byteLength(n) > 255) throw badRequest('That name is too long');
  return n;
}

/** Rename one folder. Returns { from, to }. The folder and the catalogue change together or not at all. */
export function renameFolder(db, root, folder, newName) {
  const from = toRelative(root, folder);
  if (!from) throw badRequest("The photos folder itself can't be renamed here");
  const name = checkName(newName);
  const abs = safeResolve(root, from);
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) throw notFound('That folder is no longer there. Press Sync to refresh the Library.');
  const parent = path.dirname(abs), old = path.basename(abs);
  if (name === old) return { from, to: from };
  const clash = fs.readdirSync(parent).find((n) => plain(n) === plain(name) && plain(n) !== plain(old));
  if (clash) throw new HttpError(409, `There's already something called "${clash}" here. Nothing was renamed.`);
  const target = path.join(parent, name);
  const up = from.split('/').slice(0, -1);
  try { fs.renameSync(abs, target); } catch (e) {
    throw new HttpError(409, `The folder couldn't be renamed, so nothing was changed. It may be open in another app or read-only. (${e.code || e.message})`);
  }
  try {
    // Some disks store accents differently from how they were typed; use what the disk says.
    const real = fs.readdirSync(parent).find((n) => n === name) ?? fs.readdirSync(parent).find((n) => plain(n) === plain(name)) ?? name;
    const to = [...up, real].join('/');
    db.transaction(() => {
      const stale = db.prepare("SELECT COUNT(*) FROM scan_file WHERE substr(path, 1, length(@to) + 1) = @to || '/'").pluck().get({ to });
      if (stale) throw new HttpError(409, `${stale} missing scan${stale === 1 ? ' is' : 's are'} still listed under "${real}". Press Sync and choose Forget them, then try again.`);
      moveRecords(db, from, to);
      saveLog(db, [...folderLog(db), { from, to }]);
    })();
    return { from, to };
  } catch (e) {
    fs.renameSync(target, abs);
    throw e;
  }
}
