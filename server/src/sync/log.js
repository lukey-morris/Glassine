// The log that devices share. How it works: docs/sync.md. The iPhone and Android apps have the same in
// SharedLog.swift and SharedLog.kt, so change them together. Nothing here touches the database.
import zlib from 'node:zlib';

export const VERSION = 1;
const REFS = { roll: 'roll', frame: 'frame', camera: 'camera', lens: 'lens', default_lens: 'lens', stock: 'stock' };
export const same = (a, b) => (a ?? null) === (b ?? null);
const lower = (s) => String(s ?? '').trim().toLowerCase();
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const newer = (a, b) => (a[1] - b[1] || order(a[2], b[2])) > 0;

export class SharedLog {
  /** items: uid → { t, f: { field: [value, time, device] } } */
  constructor(device, name = '') { Object.assign(this, { device, name, items: new Map(), devices: {}, clock: 0 }); }

  // MARK: Files

  json(at = Date.now()) {
    const items = {};
    for (const uid of [...this.items.keys()].sort()) {
      const { t, f } = this.items.get(uid), groups = new Map();
      for (const k of Object.keys(f).sort()) {
        const [v, time, by] = f[k], key = `${time} ${by}`;
        if (!groups.has(key)) groups.set(key, [time, by, {}]);
        groups.get(key)[2][k] = v;
      }
      items[uid] = { t, s: [...groups.values()] };
    }
    return { v: VERSION, device: this.device, name: this.name, at, devices: this.devices, items };
  }
  static pack(json) { return zlib.deflateRawSync(Buffer.from(JSON.stringify(json))); }
  static unpack(data) { return JSON.parse(zlib.inflateRawSync(data, { maxOutputLength: 256 * 1024 * 1024 })); }

  /** Takes in another device's file, or this one's own. True when something was new. */
  join(json) {
    if (!(json?.v >= 1) || typeof json.items !== 'object') throw new Error('That isn\'t a Glassine log');
    if (json.v > VERSION) throw Object.assign(new Error('Another device has a newer Glassine. Update this one to keep syncing.'), { update: true });
    let changed = false;
    for (const [uid, { t, s }] of Object.entries(json.items)) {
      let item = this.items.get(uid);
      if (!item) { this.items.set(uid, item = { t, f: {} }); changed = true; }
      for (const [time, by, fields] of s) {
        if (time > this.clock) this.clock = time;
        for (const [k, v] of Object.entries(fields)) {
          const now = [v, time, by];
          if (!item.f[k] || newer(now, item.f[k])) { item.f[k] = now; changed = true; }
        }
      }
    }
    for (const [id, d] of Object.entries(json.devices || {})) {
      const mine = this.devices[id];
      if (!mine || Math.max(d.added || 0, d.left || 0) > Math.max(mine.added || 0, mine.left || 0)) { this.devices[id] = d; changed = true; }
    }
    return changed;
  }

  // MARK: Changes made here

  stamp(now = Date.now()) { this.clock = Math.max(now, this.clock + 1); return this.clock; }
  set(uid, t, fields, time) {
    let item = this.items.get(uid);
    if (!item) this.items.set(uid, item = { t, f: {} });
    for (const [k, v] of Object.entries(fields)) item.f[k] = [v ?? null, time, this.device];
  }

  /**
   * Stamps what differs between this device's library and the records.
   * local: uid → { t, f: { field: value } }. gone: uids this device had, and deleted.
   */
  note(local, gone = [], now = Date.now()) {
    const { items: view, into, settled } = this.view();
    const todo = [], seen = new Set();
    for (const [uid, { t, f }] of local) {
      if (into.has(uid)) continue;
      const known = view.get(uid)?.f, out = {};
      for (const [k, v] of Object.entries(f)) if (!same(v, known?.[k])) out[k] = v;
      // The library is brought in line after every join, so something deleted that's here has been put back.
      if (!known && this.items.get(uid)?.f._x?.[0]) out._x = 0;
      for (const [k, v] of Object.entries(settled.get(uid) ?? {})) if (!(k in out)) out[k] = v;
      seen.add(uid);
      if (!known || Object.keys(out).length) todo.push([uid, t, out]);
    }
    for (const [uid, f] of settled) if (!seen.has(uid) && !gone.includes(uid)) todo.push([uid, this.items.get(uid).t, f]);
    const lost = new Set(gone);
    for (const uid of gone) {
      const item = this.items.get(uid);
      if (!item || !view.has(uid)) continue;
      const parent = view.get(uid).f.roll ?? view.get(uid).f.frame;
      if (parent && (item.t === 'frame' || item.t === 'exposure') && lost.has(parent)) continue; // it went with its roll, and comes back with it
      todo.push([uid, item.t, { _x: 1 }]);
    }
    for (const [uid, to] of into) if (this.items.get(uid).f._in?.[0] !== to) todo.push([uid, this.items.get(uid).t, { _in: to }]);
    if (!todo.length) return false;
    const time = this.stamp(now);
    for (const [uid, t, f] of todo) this.set(uid, t, f, time);
    return true;
  }

  // MARK: What's shown

  /** items: uid → { t, f }, with the disagreements settled. into: the uids that became another one. settled: what was changed to get there, which `note` writes down. */
  view() {
    const all = [...this.items.keys()].sort().map((uid) => [uid, this.items.get(uid)]);
    const into = this.twins(all);
    const to = (uid) => { let u = uid; while (into.has(u)) u = into.get(u); return u; };

    // The newest thing about each item, leaving out its deletion.
    const last = new Map(), raise = (uid, time) => { if (!(last.get(uid) >= time)) last.set(uid, time); };
    for (const [uid, { f }] of all) for (const k in f) if (k[0] !== '_') raise(uid, f[k][1]);
    for (const [uid, { t, f }] of all) if (t === 'exposure' && f.frame) raise(f.frame[0], last.get(uid) ?? 0);
    for (const [uid, { t, f }] of all) if (t === 'frame' && f.roll) raise(f.roll[0], last.get(uid) ?? 0);
    const dead = new Set(all.filter(([uid, { f }]) => f._x?.[0] && f._x[1] >= (last.get(uid) ?? 0)).map(([uid]) => uid));
    const items = new Map();
    for (const [uid, { t, f }] of all) {
      if (into.has(uid)) continue;
      const out = {};
      for (const k in f) {
        if (k[0] === '_' || f[k][0] === null) continue;
        const v = f[k][0];
        out[k] = REFS[k] ? to(v) : k === 'segments' ? v.split(',').map((s) => { const i = s.lastIndexOf(':'); return to(s.slice(0, i)) + s.slice(i); }).join(',') : v;
      }
      items.set(uid, { t, f: out });
    }
    for (const [uid, dest] of into) { // what only the other one knew
      const have = items.get(to(dest))?.f;
      if (have) for (const [k, [v]] of Object.entries(this.items.get(uid).f)) if (k[0] !== '_' && v !== null && have[k] === undefined) have[k] = REFS[k] ? to(v) : v;
    }

    // Deleted things go, with what was in them. Gear and film stay while something uses them.
    const parent = { frame: 'roll', exposure: 'frame' };
    for (const t of ['roll', 'frame', 'exposure']) {
      for (const [uid, i] of items) if (i.t === t && (dead.has(uid) || (parent[t] && !items.has(i.f[parent[t]])))) items.delete(uid);
    }
    const used = new Set();
    const uses = ({ f }) => { for (const k of ['camera', 'lens', 'stock', 'default_lens']) if (f[k]) used.add(f[k]); for (const s of f.segments?.split(',') ?? []) used.add(s.slice(0, s.lastIndexOf(':'))); };
    for (const i of items.values()) if (['roll', 'frame', 'exposure'].includes(i.t)) uses(i);
    for (const t of ['camera', 'barcode', '']) { // a camera can use a lens
      for (const [uid, i] of items) if ((t ? i.t === t : !['roll', 'frame', 'exposure', 'camera', 'barcode'].includes(i.t)) && dead.has(uid) && !used.has(uid)) items.delete(uid); else if (i.t === t) uses(i);
    }
    for (const [uid, i] of items) { // half an item can't be shown yet
      const need = { roll: ['stock', 'status', 'format'], frame: ['number'], barcode: ['stock'], camera: ['name'], lens: ['name'], stock: ['name'] }[i.t] ?? [];
      if (need.some((k) => i.f[k] === undefined) || (i.f.stock && !items.has(i.f.stock))) items.delete(uid);
      else for (const k of ['camera', 'lens', 'default_lens']) if (i.f[k] && !items.has(i.f[k])) delete i.f[k];
    }

    const settled = new Map();
    const settle = (uid, f) => {
      const now = items.get(uid).f;
      for (const [k, v] of Object.entries(f)) if (v === null) delete now[k]; else now[k] = v;
      settled.set(uid, { ...settled.get(uid), ...f });
    };
    this.settleCameras(items, settle);
    const codes = new Set();
    for (const [uid, { t, f }] of items) if (t === 'roll' && f.code) { if (codes.has(f.code)) settle(uid, { code: null }); else codes.add(f.code); }
    this.settleNumbers(items, settle);
    return { items, into, settled };
  }

  /** Cameras and lenses that are the same one, added on two devices. */
  twins(all) {
    const into = new Map(), groups = new Map();
    for (const [uid, { t, f }] of all) {
      if (f._in?.[0]) { if (this.items.has(f._in[0]) && f._in[0] < uid) into.set(uid, f._in[0]); continue; }
      if ((t !== 'camera' && t !== 'lens') || !f.name || f._x?.[0]) continue;
      const first = Object.entries(f).filter(([k]) => k[0] !== '_').map(([, v]) => v).reduce((a, b) => (newer(a, b) ? b : a));
      const key = JSON.stringify([t, lower(f.name[0]), t === 'camera' ? f.format?.[0] ?? null : null]);
      groups.set(key, [...(groups.get(key) ?? []), { uid, by: first[2], serial: lower(f.serial?.[0]) }]);
    }
    for (const g of groups.values()) {
      const sole = (a) => g.filter((b) => b.by === a.by).length === 1, kept = [];
      for (const a of g) {
        const b = kept.find((k) => k.all.every((o) => o.by !== a.by) && (k.serial === a.serial || ((!k.serial || !a.serial) && k.all.every(sole) && sole(a))));
        if (b) { into.set(a.uid, b.uid); b.serial ||= a.serial; b.all.push(a); } else kept.push({ uid: a.uid, serial: a.serial, all: [a] });
      }
    }
    return into;
  }

  settleCameras(items, settle) {
    const inside = new Map();
    for (const [uid, { t, f }] of items) if (t === 'roll' && f.status === 'loaded' && f.camera) inside.set(f.camera, [...(inside.get(f.camera) ?? []), uid]);
    for (const [camera, rolls] of inside) {
      if (rolls.length < 2) continue;
      const at = (uid) => this.items.get(uid).f.camera;
      rolls.sort((a, b) => (newer(at(a), at(b)) ? 1 : newer(at(b), at(a)) ? -1 : order(a, b))); // the one put in last is last
      if (!items.get(camera).f.backs) {
        for (const uid of rolls.slice(0, -1)) settle(uid, { segments: items.get(uid).f.segments ?? `${camera}:1`, camera: null, back: null });
      } else {
        const used = new Set(rolls.map((uid) => items.get(uid).f.back).filter(Boolean)), seen = new Set();
        for (const uid of rolls) {
          const { f } = items.get(uid);
          if (f.back && seen.has(f.back)) { const free = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(l)); settle(uid, { back: free ?? null }); }
          if (f.back) { seen.add(f.back); used.add(f.back); }
        }
      }
    }
  }

  settleNumbers(items, settle) {
    const rolls = new Map();
    for (const [uid, { t, f }] of items) if (t === 'frame') rolls.set(f.roll, [...(rolls.get(f.roll) ?? []), { uid, f, n: f.number, at: String(f.taken_at ?? '').replace(' ', 'T') }]);
    for (const [roll, frames] of rolls) {
      frames.sort((a, b) => a.n - b.n || order(a.at, b.at) || order(a.uid, b.uid));
      for (let i = 0; i < frames.length;) {
        // A run is every frame that ends up beside a number used twice.
        let end = i + 1, next = frames[i].n + 1, clash = false;
        while (end < frames.length && frames[end].n < next) { clash = true; end++; next++; }
        if (clash) {
          const run = frames.slice(i, end), n = run[0].n;
          if (run.every((r) => r.at)) run.sort((a, b) => order(a.at, b.at) || a.n - b.n || order(a.uid, b.uid));
          run.forEach((r, j) => { if (r.f.number !== n + j) settle(r.uid, { number: n + j }); });
          settle(roll, { check: run.map((r) => r.f.number).join(',') }); // for the user to look at. Cleared once they have
        }
        i = end;
      }
    }
  }
}
