// This computer's side of the log that devices share (docs/sync.md): reads the library as records, and writes records to the library.
import crypto from 'node:crypto';
import { insertRow, updateRow } from '../util.js';
import { nextRollCode, today } from '../film.js';
import { MORE_STOCKS, STOCK_SEED } from '../seed.js';
import { SharedLog, same } from './log.js';

/** The uid of something that's the same thing wherever it has the same name. */
const named = (type, name) => `${type}:${name.trim().toLowerCase().normalize('NFC')}`;
const LENS = 'lens', EXPOSURE = ['aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'filter', 'notes', 'focus', 'exposure_mode'];
/** What each type is here. cols are kept under their own names; refs hold another item's uid. In this order, so what's referred to comes first. */
const TYPES = {
  format: { table: 'film_format', cols: ['name', 'width_mm', 'height_mm', 'exposures'], uid: (r) => named('format', r.name) },
  stock: { table: 'film_stock', cols: ['manufacturer', 'name', 'box_iso', 'type', 'process', 'notes', 'low_at'], uid: (r) => named('stock', `${r.manufacturer} ${r.name}`) },
  lens: { table: 'lens', cols: ['name', 'make', 'mount', 'focal_mm', 'max_aperture', 'apertures', 'serial', 'archived'] },
  camera: { table: 'camera', cols: ['name', 'make', 'model', 'format', 'log_mode', 'serial', 'archived', 'backs', 'notes'], refs: { default_lens: ['default_lens_id', LENS] } },
  barcode: { table: 'film_barcode', id: 'rowid', cols: ['code', 'format', 'exposures', 'pack'], refs: { stock: ['stock_id', 'stock'] }, uid: (r) => `barcode:${r.code}` },
  roll: { table: 'film_roll', cols: ['code', 'format', 'exposures', 'purchased_on', 'supplier', 'price_cents', 'expires_on', 'storage', 'status', 'loaded_on', 'shot_iso', 'finished_on', 'lab', 'dev_notes', 'dev_cost_cents', 'sent_on', 'returned_on',
    'scanned_on', 'location', 'lat', 'lng', 'scanned_by', 'log_mode', 'binder', 'binder_page', 'binder_note', 'back', 'notes'], refs: { stock: ['stock_id', 'stock'], camera: ['camera_id', 'camera'], lens: ['lens_id', LENS] } },
  frame: { table: 'frame', cols: ['number', ...EXPOSURE, 'location', 'place_point', 'assumed', 'rating', 'flag', 'photo'], refs: { roll: ['roll_id', 'roll'], lens: ['lens_id', LENS] }, uid: (r) => r.client_id },
  exposure: { table: 'exposure', cols: EXPOSURE, refs: { frame: ['frame_id', 'frame'], lens: ['lens_id', LENS] }, uid: (r) => r.client_id },
};
const NEEDED = { log_mode: 'frames', archived: 0, backs: 0, pack: 1 }; // columns that can't be empty
const newId = () => crypto.randomBytes(16).toString('hex');
const SEEDED = new Set([...STOCK_SEED, ...MORE_STOCKS].map(([make, name]) => `${make} ${name}`.toLowerCase()));
/** A photo goes by the same name everywhere, without dashes. */
export const photoName = (file) => file?.replaceAll('-', '') ?? null;

// What makes a row in a backup the same thing as the row that has its id now.
const SAME = { camera: ['name'], lens: ['name'], stock: ['manufacturer', 'name'], format: ['name'], barcode: ['code'], roll: ['stock_id', 'format', 'purchased_on'], frame: ['roll_id', 'number'], exposure: ['client_id'] };

/** What Sync knows, to carry over when a backup replaces the library. */
export function kept(db) {
  const records = db.prepare("SELECT value FROM sync_log WHERE key = 'records'").pluck().get();
  if (!records) return null;
  const rows = [];
  for (const [t, cols] of Object.entries(SAME)) {
    const { table, id = 'id' } = TYPES[t];
    for (const r of db.prepare(`SELECT u.uid, u.local, ${cols.map((c) => `x.${c}`).join(', ')} FROM sync_uid u JOIN ${table} x ON x.${id} = u.local WHERE u.type = ?`).all(t)) rows.push({ t, ...r });
  }
  return { records, rows };
}
/** Without it, everything in a backup from before Sync would look new, and end up in the log twice. */
export function carryOver(db, was) {
  // Under a new name, as the backup may be from another computer that syncs too.
  db.prepare("DELETE FROM sync_log WHERE key = 'device'").run();
  if (was) {
    db.prepare("INSERT OR REPLACE INTO sync_log (key, value) VALUES ('records', ?)").run(was.records);
    const add = db.prepare('INSERT OR IGNORE INTO sync_uid (type, uid, local) VALUES (?, ?, ?)'), has = db.prepare('SELECT 1 FROM sync_uid WHERE type = ? AND local = ?');
    for (const { t, uid, local, ...f } of was.rows) {
      const { table, id = 'id' } = TYPES[t];
      if (has.get(t, local) || !db.prepare(`SELECT 1 FROM ${table} WHERE ${id} = @local AND ${SAME[t].map((c) => `${c} IS @${c}`).join(' AND ')}`).get({ local, ...f })) continue;
      if (t === 'frame' && !db.prepare('UPDATE OR IGNORE frame SET client_id = COALESCE(client_id, ?) WHERE id = ?').run(uid, local).changes) continue;
      add.run(t, uid, local);
    }
  }
  if (db.prepare("SELECT 1 FROM sync_log WHERE key = 'records'").get()) db.prepare("INSERT OR REPLACE INTO sync_log (key, value) VALUES ('restored', '1')").run();
}

export class Shared {
  constructor(db) { this.db = db; this.log = null; }

  get(key) { return this.db.prepare('SELECT value FROM sync_log WHERE key = ?').pluck().get(key) ?? null; }
  put(key, value) { this.db.prepare('INSERT OR REPLACE INTO sync_log (key, value) VALUES (?, ?)').run(key, value); }

  /** Starts keeping records under this device id, or carries on with the ones kept. */
  open(name) {
    if (this.log) return this.log;
    let device = this.get('device');
    if (!device) this.put('device', device = newId());
    const log = new SharedLog(device, name), kept = this.get('records');
    if (kept) log.join(SharedLog.unpack(Buffer.from(kept)));
    if (!log.devices[device]) log.devices[device] = { name, added: Date.now() };
    this.log = log;
    return log;
  }
  save() { this.put('records', SharedLog.pack(this.log.json())); }
  /** Brings the records up to date with the library. True when something had changed. */
  note(now) {
    return this.db.transaction(() => {
      const { rows, gone } = this.read();
      const changed = this.log.note(rows, gone, now);
      this.db.prepare('DELETE FROM sync_uid WHERE local IS NULL').run();
      if (changed) this.save();
      return changed;
    })();
  }

  /** Takes in other devices' files. What was changed here is noted first. True when something was new. */
  take(files, now) {
    return this.db.transaction(() => {
      this.note(now);
      let news = false;
      try {
        for (const f of files) news = this.log.join(f) || news;
      } catch (e) { this.log = null; throw e; } // the transaction puts the kept records back
      if (!news) return false;
      this.write();
      // What only a computer does, such as giving a roll its code, and what couldn't be written as it was.
      this.note(now);
      this.save();
      return true;
    })();
  }

  /**
   * After a backup was restored: what the log knows as newer comes back, except deletions of what the backup had. Those
   * things were restored on purpose, so they're put back on the other devices too.
   */
  rejoin() {
    if (!this.get('restored')) return;
    this.db.transaction(() => {
      const { rows } = this.read(), { items, into } = this.log.view();
      this.log.note(new Map([...rows].filter(([uid]) => !items.has(uid) && !into.has(uid))));
      this.write();
      this.db.prepare("DELETE FROM sync_log WHERE key = 'restored'").run();
      this.db.prepare('DELETE FROM sync_uid WHERE local IS NULL').run();
      this.save();
    })();
  }

  /** The library as records, and the uids of what has been deleted. */
  read() {
    const { db } = this, rows = new Map(), uids = {};
    const gone = db.prepare('SELECT uid FROM sync_uid WHERE local IS NULL').pluck().all();
    const add = db.prepare('INSERT OR REPLACE INTO sync_uid (type, uid, local) VALUES (?, ?, ?)');
    const claim = { frame: db.prepare('UPDATE frame SET client_id = ? WHERE id = ?'), exposure: null };
    const used = new Set(db.prepare('SELECT stock_id FROM film_roll UNION SELECT stock_id FROM film_barcode').pluck().all());
    for (const [t, { table, id = 'id', cols, refs = {}, uid }] of Object.entries(TYPES)) {
      const known = uids[t] = new Map(db.prepare('SELECT local, uid FROM sync_uid WHERE type = ? AND local IS NOT NULL').all(t).map((r) => [r.local, r.uid]));
      for (const r of db.prepare(`SELECT ${id} AS _id, * FROM ${table}`).all()) {
        let u = known.get(r._id);
        if (!u) {
          // The built-in films are in every app already.
          if (t === 'stock' && !used.has(r._id) && r.low_at == null && r.notes == null && SEEDED.has(`${r.manufacturer} ${r.name}`.toLowerCase())) continue;
          u = uid?.(r) || newId();
          if (t === 'frame' && !r.client_id) claim.frame.run(u, r._id);
          if (rows.has(u)) u = newId(); // the same film twice
          add.run(t, u, r._id);
          known.set(r._id, u);
        }
        const f = {};
        for (const c of cols) f[c] = r[c];
        if (t === 'frame') f.photo = photoName(r.photo);
        for (const [k, [col, type]] of Object.entries(refs)) f[k] = r[col] == null ? null : uids[type].get(r[col]) ?? null;
        rows.set(u, { t, f });
      }
    }
    const parts = new Map();
    for (const s of db.prepare('SELECT roll_id, camera_id, start_frame FROM roll_camera ORDER BY roll_id, start_frame').all()) parts.set(s.roll_id, [...(parts.get(s.roll_id) ?? []), `${uids.camera.get(s.camera_id)}:${s.start_frame}`]);
    for (const [local, u] of uids.roll) if (rows.has(u)) rows.get(u).f.segments = parts.get(local)?.join(',') ?? null;
    return { rows, gone: gone.filter((u) => !rows.has(u)) };
  }

  /** Makes the library match the records. */
  write() {
    const { db } = this, { items, into } = this.log.view();
    const map = {};
    for (const t of Object.keys(TYPES)) map[t] = new Map(db.prepare('SELECT uid, local FROM sync_uid WHERE type = ? AND local IS NOT NULL').all(t).map((r) => [r.uid, r.local]));
    const link = db.prepare('INSERT OR REPLACE INTO sync_uid (type, uid, local) VALUES (?, ?, ?)'), unlink = db.prepare('DELETE FROM sync_uid WHERE type = ? AND uid = ?');

    // Two of the same camera or lens that turned out to be one: its row takes the uid that stays.
    const spare = [];
    for (const [uid] of into) {
      const t = ['camera', 'lens'].find((k) => map[k].has(uid));
      if (!t) continue;
      let to = uid;
      while (into.has(to)) to = into.get(to);
      const local = map[t].get(uid);
      unlink.run(t, uid);
      map[t].delete(uid);
      if (map[t].has(to)) spare.push([t, local]); else { map[t].set(to, local); link.run(t, to, local); }
    }

    // Numbers and codes can swap places, so the ones that change step aside first.
    for (const [uid, { t, f }] of items) {
      const local = map[t]?.get(uid);
      if (local == null) continue;
      if (t === 'frame') db.prepare('UPDATE frame SET number = -id WHERE id = ? AND number <> ?').run(local, f.number);
      if (t === 'roll') db.prepare('UPDATE film_roll SET code = NULL WHERE id = ? AND code IS NOT ?').run(local, f.code ?? null);
    }
    // Frames that go make room for their numbers.
    for (const t of ['exposure', 'frame']) for (const [uid, local] of map[t]) if (!items.has(uid)) this.drop(t, uid, local);

    for (const [t, { table, id = 'id', cols, refs = {} }] of Object.entries(TYPES)) {
      const now = db.prepare(`SELECT * FROM ${table} WHERE ${id} = ?`);
      for (const [uid, item] of items) {
        if (item.t !== t) continue;
        const f = {};
        for (const c of cols) f[c] = item.f[c] ?? NEEDED[c] ?? null;
        for (const [k, [col, type]] of Object.entries(refs)) f[col] = item.f[k] == null ? null : map[type].get(item.f[k]) ?? null;
        if (t === 'camera') f.format ??= '35mm';
        if (t === 'stock') { f.manufacturer ??= ''; f.box_iso ??= 100; f.type ??= 'colour_neg'; f.process ??= 'C-41'; }
        let local = map[t].get(uid) ?? (t === 'stock' || t === 'format' || t === 'barcode' ? this.find(t, f) : null);
        if (t === 'roll' && !f.code && f.status !== 'in_stock') f.code = nextRollCode(db, String(f.loaded_on || f.finished_on || today()).slice(0, 4));
        try {
          if (local == null) {
            if (t === 'frame' || t === 'exposure') f.client_id = uid;
            local = insertRow(db, table, f);
          } else {
            const old = now.get(local);
            if (t === 'frame' && photoName(old.photo) === f.photo) delete f.photo;
            for (const k of Object.keys(f)) if (same(f[k], old[k])) delete f[k];
            if (id === 'id') updateRow(db, table, local, f);
            else if (Object.keys(f).length) db.prepare(`UPDATE ${table} SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')} WHERE rowid = @_row`).run({ ...f, _row: local });
          }
        } catch (e) {
          if (!String(e.code).startsWith('SQLITE_CONSTRAINT')) throw e;
          continue; // a newer app may allow what this one can't hold
        }
        if (map[t].get(uid) !== local) { map[t].set(uid, local); link.run(t, uid, local); }
      }
    }
    for (const [uid, { t, f }] of items) if (t === 'roll' && map.roll.has(uid)) this.cameras(map.roll.get(uid), f, map.camera);
    for (const [t, local] of spare) this.repoint(t, local, map[t]);
    for (const t of ['roll', 'barcode', 'camera', 'lens', 'stock', 'format']) for (const [uid, local] of map[t]) if (!items.has(uid)) this.drop(t, uid, local);
  }

  /** Deletes a row the records say is gone. One that something here still needs stays, and is noted as back. */
  drop(t, uid, local) {
    const { db } = this, { table, id = 'id' } = TYPES[t];
    if (t === 'roll' && db.prepare('SELECT 1 FROM scan_file WHERE roll_id = ?').get(local)) return;
    try { db.prepare(`DELETE FROM ${table} WHERE ${id} = ?`).run(local); } catch (e) {
      if (!String(e.code).startsWith('SQLITE_CONSTRAINT')) throw e;
      return;
    }
    db.prepare('DELETE FROM sync_uid WHERE type = ? AND uid = ?').run(t, uid);
  }
  /** Film, formats and barcodes that are here under the same name. */
  find(t, f) {
    const { db } = this;
    if (t === 'stock') return db.prepare('SELECT id FROM film_stock WHERE manufacturer = ? COLLATE NOCASE AND name = ? COLLATE NOCASE').pluck().get(f.manufacturer, f.name) ?? null;
    if (t === 'format') return db.prepare('SELECT id FROM film_format WHERE name = ?').pluck().get(f.name) ?? null;
    return db.prepare('SELECT rowid FROM film_barcode WHERE code = ?').pluck().get(f.code) ?? null;
  }
  /** Which camera took over from which frame. */
  cameras(roll, f, ids) {
    const { db } = this;
    const now = db.prepare('SELECT camera_id, start_frame, loaded_on FROM roll_camera WHERE roll_id = ? ORDER BY start_frame').all(roll);
    const want = (f.segments?.split(',') ?? []).map((s) => { const i = s.lastIndexOf(':'); return { camera_id: ids.get(s.slice(0, i)), start_frame: Number(s.slice(i + 1)) }; }).filter((s) => s.camera_id != null && s.start_frame >= 1);
    if (now.length === want.length && now.every((s, i) => s.camera_id === want[i].camera_id && s.start_frame === want[i].start_frame)) return;
    db.prepare('DELETE FROM roll_camera WHERE roll_id = ?').run(roll);
    const add = db.prepare('INSERT OR IGNORE INTO roll_camera (roll_id, camera_id, start_frame, loaded_on) VALUES (?, ?, ?, ?)');
    for (const s of want) add.run(roll, s.camera_id, s.start_frame, now.find((n) => n.camera_id === s.camera_id && n.start_frame === s.start_frame)?.loaded_on ?? null);
  }
  /** Removes the second row of a camera or lens. The records already point everything they hold at the first. */
  repoint(t, local) {
    const { db } = this;
    if (t === 'camera' && db.prepare('SELECT 1 FROM roll_camera WHERE camera_id = @id UNION SELECT 1 FROM film_roll WHERE camera_id = @id').get({ id: local })) return;
    db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(local);
  }
}
