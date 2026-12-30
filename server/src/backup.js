// Daily copies of glassine.db, plus restore. A copy is made with VACUUM INTO, which gives a
// complete, consistent file while the app is running (unlike copying the .db, which misses the WAL).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { prepareDb } from './db.js';
import { migrations } from './migrations.js';
import { nowLocal, today } from './film.js';
import { folderLog, replayRenames } from './folders.js';
import { HttpError, notFound, badRequest } from './util.js';
import { carryOver, kept } from './sync/shared.js';

const KINDS = ['daily', 'manual', 'before-update', 'before-restore'];
const NAME = /^glassine-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?-(daily|manual|before-update|before-restore)\.db$/;
const KEEP = { daily: 30, 'before-update': 5, 'before-restore': 5 }; // manual backups are never pruned

/** Write a backup of an open database into dir. Returns its file name. */
export function snapshot(db, dir, kind) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = nowLocal().replace(/[-:]/g, '').replace('T', '-');
  let name = `glassine-${stamp}-${kind}.db`;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `glassine-${stamp}-${n}-${kind}.db`;
  const tmp = path.join(dir, `.${name}.tmp`);
  fs.rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  fs.renameSync(tmp, path.join(dir, name)); // a half-written copy never looks like a backup
  return name;
}

export class Backups {
  constructor(db, config, log) {
    this.db = db;
    this.config = config;
    this.log = log;
    this.busy = 0; // jobs changing scan files; restoring in the middle of one would lose their records
    this.error = null;
  }

  get defaultDir() { return path.join(this.config.dataDir, 'backups'); }
  setting(k) { return this.db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(k) ?? null; }
  get dir() { return this.setting('backup_dir') || this.defaultDir; }

  start() {
    if (this.db.file === ':memory:') return;
    this.daily();
    this.timer = setInterval(() => this.daily(), 60 * 60 * 1000);
    this.timer.unref();
  }
  stop() { clearInterval(this.timer); }

  /** Make today's backup if there isn't one yet. Never throws: a backup problem mustn't stop the app. */
  daily() {
    try {
      const day = today();
      if (this.list(this.dir).some((b) => b.kind === 'daily' && b.at.startsWith(day))) { this.error = null; return; }
      this.create('daily');
    } catch (e) {
      this.error = `Today's backup failed: ${e.message}`;
      this.log?.error?.(e);
    }
  }

  /** Back up into the chosen folder; if it's unreachable, into the app's own folder instead. */
  create(kind) {
    let dir = this.dir, name;
    this.error = null;
    try {
      // A chosen folder on a drive that isn't connected must not be recreated as an empty path.
      if (dir !== this.defaultDir && !fs.existsSync(dir)) throw new Error('folder not found');
      name = snapshot(this.db, dir, kind);
    } catch (e) {
      if (dir === this.defaultDir) throw e;
      this.error = `Couldn't write to ${dir} (${e.message}). The latest backup is in the app's own folder instead.`;
      dir = this.defaultDir;
      if (kind === 'daily' && this.list(dir).some((b) => b.kind === 'daily' && b.at.startsWith(today()))) return null;
      name = snapshot(this.db, dir, kind);
    }
    this.prune(dir);
    return { name, dir };
  }

  list(dir) {
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.map((name) => {
      const m = name.match(NAME);
      if (!m) return null;
      let bytes;
      try { bytes = fs.statSync(path.join(dir, name)).size; } catch { return null; }
      return { name, kind: m[7], at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`, bytes, dir };
    }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  }

  /** Backups in the chosen folder and the app's own, newest first. */
  all() {
    const dirs = [...new Set([this.dir, this.defaultDir])];
    return dirs.flatMap((d) => this.list(d)).sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  }

  prune(dir) {
    for (const kind of KINDS) {
      if (!KEEP[kind]) continue;
      for (const b of this.list(dir).filter((x) => x.kind === kind).slice(KEEP[kind])) fs.rmSync(path.join(dir, b.name), { force: true });
    }
  }

  find(name) {
    if (!NAME.test(String(name))) throw badRequest('Not a Glassine backup');
    const b = this.all().find((x) => x.name === name);
    if (!b) throw notFound('That backup no longer exists');
    return path.join(b.dir, b.name);
  }

  /** Refuse anything that isn't a healthy Glassine database this version can read. */
  check(file) {
    let d;
    try {
      d = new DatabaseSync(file, { readOnly: true });
      if (Object.values(d.prepare('PRAGMA quick_check').get())[0] !== 'ok') throw new Error('damaged');
      d.prepare('SELECT COUNT(*) FROM film_roll').get();
      const v = Object.values(d.prepare('SELECT MAX(version) FROM schema_migrations').get())[0];
      if (v > migrations.at(-1).version) throw new HttpError(409, 'That backup is from a newer version of Glassine. Update the app first.');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw badRequest('That backup is damaged and can\'t be restored. Nothing was changed.');
    } finally { d?.close(); }
  }

  /**
   * Replace the library with a backup. The current library is backed up first, and a few things
   * describe the files and this computer rather than the library, so they carry over:
   *  - original EXIF of files tagged since the backup (otherwise the next write would save the
   *    already-changed tags as the "original");
   *  - file and folder names changed by Glassine since the backup;
   *  - the photos folder, backup folder and paired iPhones.
   */
  restore(name) {
    if (this.busy) throw new HttpError(409, 'Glassine is still writing files. Try again when it has finished.');
    const file = this.find(name);
    this.check(file);
    const { db } = this;
    const safety = this.create('before-restore');

    const originals = [...db.prepare('SELECT path, original_exif FROM scan_file WHERE original_exif IS NOT NULL').all(),
      ...db.prepare('SELECT path, original_exif FROM original_exif_archive').all()];
    const renamed = db.prepare('SELECT path, original_name FROM scan_file WHERE original_name IS NOT NULL').all();
    const folders = folderLog(db);
    const keep = db.prepare("SELECT key, value FROM setting WHERE key IN ('photos_dir', 'backup_dir', 'phone_sync')").all();
    const phones = db.prepare('SELECT name, token_hash, paired_at, last_seen FROM sync_device').all();
    const purchases = db.prepare('SELECT id, at FROM sync_op').all();
    const sync = kept(db);

    const swap = (from) => {
      db.close();
      const tmp = db.file + '.restore';
      fs.copyFileSync(from, tmp);
      for (const ext of ['-wal', '-shm']) fs.rmSync(db.file + ext, { force: true });
      fs.renameSync(tmp, db.file);
      db.reopen();
      prepareDb(db);
    };
    try {
      swap(file);
      db.transaction(() => {
        replayRenames(db, folders); // before the file names, whose paths are already the new ones
        const has = db.prepare('SELECT 1 FROM scan_file WHERE path = ?');
        const move = db.prepare('UPDATE scan_file SET path = ?, original_name = ? WHERE path = ?');
        for (const r of renamed) {
          const old = r.path.split('/').slice(0, -1).concat(r.original_name).join('/');
          if (!has.get(r.path) && has.get(old)) move.run(r.path, r.original_name, old);
        }
        const fill = db.prepare('UPDATE scan_file SET original_exif = ? WHERE path = ? AND original_exif IS NULL');
        const archive = db.prepare('INSERT OR IGNORE INTO original_exif_archive (path, original_exif) VALUES (?, ?)');
        for (const o of originals) if (!fill.run(o.original_exif, o.path).changes && !has.get(o.path)) archive.run(o.path, o.original_exif);
        const put = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
        // Sync is off after a restore, and what was done since comes back if it's turned on again (see Shared.rejoin).
        db.prepare("DELETE FROM setting WHERE key IN ('photos_dir', 'backup_dir', 'phone_sync') OR key LIKE 'group~_%' ESCAPE '~'").run();
        carryOver(db, sync);
        db.prepare('DELETE FROM sync_device').run();
        for (const p of phones) db.prepare('INSERT INTO sync_device (name, token_hash, paired_at, last_seen) VALUES (?, ?, ?, ?)').run(p.name, p.token_hash, p.paired_at, p.last_seen);
        for (const p of purchases) db.prepare('INSERT OR IGNORE INTO sync_op (id, at) VALUES (?, ?)').run(p.id, p.at);
        for (const k of keep) put.run(k.key, k.value);
      })();
    } catch (e) {
      swap(path.join(safety.dir, safety.name));
      throw new HttpError(500, `Restore failed, so your library was left as it was. ${e.message}`);
    }
    return { restored: name, safety: safety.name };
  }
}
