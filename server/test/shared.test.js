import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { SharedLog } from '../src/sync/log.js';
import { Shared } from '../src/sync/shared.js';

const T = 1798667194000;
/** A device that keeps its library as records, like a phone. */
class Device {
  constructor(id) { this.log = new SharedLog(id); this.lib = new Map(); this.t = T; }
  put(uid, t, f, at) { const i = this.lib.get(uid) ?? { t, f: {} }; this.lib.set(uid, { t, f: { ...i.f, ...f } }); this.log.note(this.lib, [], at ?? ++this.t); }
  drop(uid, at) { this.lib.delete(uid); this.log.note(this.lib, [uid], at ?? ++this.t); }
  from(...others) { for (const o of others) this.log.join(SharedLog.unpack(SharedLog.pack(o.log.json()))); this.settle(); }
  settle() { this.lib = this.log.view().items; this.log.note(this.lib, [], ++this.t); }
  get(uid) { return this.lib.get(uid)?.f; }
}
const all = (...ds) => { for (let i = 0; i < 2; i++) for (const d of ds) d.from(...ds.filter((o) => o !== d)); };
const alike = (...ds) => { for (const d of ds.slice(1)) assert.deepEqual([...d.lib].sort(), [...ds[0].lib].sort()); };
const start = (...ds) => {
  ds[0].put('stock:ilford hp5 plus', 'stock', { manufacturer: 'Ilford', name: 'HP5 Plus', box_iso: 400 });
  ds[0].put('cam', 'camera', { name: 'Leica M4', format: '35mm' });
  ds[0].put('r1', 'roll', { stock: 'stock:ilford hp5 plus', status: 'loaded', format: '35mm', camera: 'cam' });
  all(...ds);
};
const shot = (d, uid, number, f = {}, roll = 'r1') => d.put(uid, 'frame', { roll, number, aperture: 8, ...f });

test('different details of one shot are both kept, and the latest of the same one', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a, b);
  shot(a, 'f1', 1);
  all(a, b);
  a.put('f1', 'frame', { aperture: 4 }, T + 100);
  b.put('f1', 'frame', { notes: 'By the river', aperture: 2 }, T + 200);
  all(a, b);
  alike(a, b);
  assert.deepEqual([a.get('f1').aperture, a.get('f1').notes], [2, 'By the river']);
});

test('shots with the same number are all kept, in the order they were taken', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a, b);
  shot(a, 'x1', 1, { taken_at: '2026-12-30T10:00:00' });
  all(a, b);
  shot(a, 'x2', 2, { taken_at: '2026-12-30T10:10:00' });
  shot(a, 'x3', 3, { taken_at: '2026-12-30T10:30:00' });
  shot(b, 'y2', 2, { taken_at: '2026-12-30T10:20:00' });
  shot(b, 'y3', 3, { taken_at: '2026-12-30T10:40:00' });
  all(a, b);
  alike(a, b);
  assert.deepEqual(['x1', 'x2', 'y2', 'x3', 'y3'].map((u) => b.get(u).number), [1, 2, 3, 4, 5]);
  assert.equal(a.get('r1').check, '2,3,4,5');
  assert.equal(b.log.view().settled.size, 0, 'it\'s written down');
  b.drop('y2');
  all(a, b);
  assert.deepEqual(['x1', 'x2', 'x3', 'y3'].map((u) => a.get(u).number), [1, 2, 4, 5], 'and stays put');
});

test('of two rolls in one camera, the last one stays in', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a, b);
  const roll = { stock: 'stock:ilford hp5 plus', status: 'loaded', format: '35mm', camera: 'cam' };
  a.drop('r1');
  all(a, b);
  a.put('ra', 'roll', roll, T + 500);
  b.put('rb', 'roll', roll, T + 600);
  shot(a, 'fa', 1, {}, 'ra');
  all(a, b);
  alike(a, b);
  assert.deepEqual([a.get('rb').camera, a.get('ra').camera, a.get('ra').segments, a.get('fa').roll], ['cam', undefined, 'cam:1', 'ra']);
  a.put('rb', 'roll', { status: 'exposed', camera: null });
  all(a, b);
  assert.equal(b.get('ra').camera, undefined, 'it doesn\'t go back in by itself');
});

test('film backs that got the same letter', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a, b);
  a.put('cam', 'camera', { backs: 1 });
  a.put('r1', 'roll', { back: 'A' });
  all(a, b);
  const roll = { stock: 'stock:ilford hp5 plus', status: 'loaded', format: '35mm', camera: 'cam', back: 'B' };
  a.put('ra', 'roll', roll, T + 500);
  b.put('rb', 'roll', roll, T + 400);
  all(a, b);
  alike(a, b);
  assert.deepEqual(['r1', 'ra', 'rb'].map((r) => a.get(r).back), ['A', 'C', 'B']);
});

test('a deletion reaches the others, unless the roll was used since', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a, b);
  shot(a, 'f1', 1);
  shot(a, 'f2', 2);
  all(a, b);
  b.drop('f1');
  all(a, b);
  alike(a, b);
  assert.equal(a.get('f1'), undefined);
  // The whole roll, while the other one takes a shot on it.
  for (const u of ['r1', 'f2']) a.lib.delete(u);
  a.log.note(a.lib, ['r1', 'f2'], T + 1000);
  shot(b, 'f3', 3, {}, 'r1');
  b.put('f3', 'frame', { notes: 'late' }, T + 2000);
  all(a, b);
  alike(a, b);
  assert.deepEqual(['r1', 'f2', 'f3'].map((u) => !!a.get(u)), [true, true, true]);
  // Nobody uses it: it goes everywhere, and putting it back works.
  const kept = structuredClone(a.lib);
  for (const u of ['r1', 'f2', 'f3']) a.lib.delete(u);
  a.log.note(a.lib, ['r1', 'f2', 'f3'], T + 3000);
  all(a, b);
  assert.equal(b.get('f3'), undefined);
  a.lib = kept;
  a.log.note(a.lib, [], T + 4000);
  all(a, b);
  alike(a, b);
  assert.equal(b.get('f3').notes, 'late');
});

test('the same camera on two devices becomes one, and stays one', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  a.put('m1', 'camera', { name: 'Leica M4', format: '35mm' });
  b.put('m2', 'camera', { name: 'leica m4 ', format: '35mm', serial: '123' });
  b.put('n1', 'camera', { name: 'Nikon FM2', format: '35mm', serial: '1' });
  a.put('n2', 'camera', { name: 'Nikon FM2', format: '35mm', serial: '2' });
  b.put('stock:x', 'stock', { name: 'X' });
  b.put('r', 'roll', { stock: 'stock:x', status: 'loaded', format: '35mm', camera: 'm2' });
  all(a, b);
  alike(a, b);
  assert.deepEqual([a.get('m2'), a.get('m1').serial, b.get('r').camera, !!a.get('n1'), !!a.get('n2')], [undefined, '123', 'm1', true, true]);
  a.put('m1', 'camera', { name: 'M4 black' });
  all(a, b);
  alike(a, b);
  assert.equal(b.get('m2'), undefined);
});

test('what a newer version adds is passed on', () => {
  const [a, b] = [new Device('a'), new Device('b')];
  start(a);
  a.log.set('z', 'tripod', { legs: 3 }, T + 50);
  a.log.set('cam', 'camera', { strap: 'red' }, T + 50);
  b.from(a);
  assert.deepEqual([b.log.json().items.z.s[0][2], b.log.view().items.get('cam').f.strap], [{ legs: 3 }, 'red']);
  assert.throws(() => b.log.join({ v: 2, items: {} }), /newer Glassine/);
});

test('any order gives the same log', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 40; round++) {
    const ds = ['a', 'b', 'c'].map((n) => new Device(n));
    start(...ds);
    for (let i = 0; i < 60; i++) {
      const d = ds[rnd(3)];
      const what = rnd(10), frames = [...d.lib].filter(([, x]) => x.t === 'frame').map(([u]) => u), rolls = [...d.lib].filter(([, x]) => x.t === 'roll').map(([u]) => u);
      const at = T + 1000 + i * 10 + rnd(300);
      if (what < 4 && rolls.length) d.put(`f${round}-${i}`, 'frame', { roll: rolls[rnd(rolls.length)], number: 1 + rnd(6), taken_at: `2026-12-30T10:${10 + rnd(40)}:00` }, at);
      else if (what < 5 && frames.length) d.put(frames[rnd(frames.length)], 'frame', { aperture: 1 + rnd(9) }, at);
      else if (what < 6 && frames.length) d.drop(frames[rnd(frames.length)], at);
      else if (what < 7) { d.put(`r${round}-${i}`, 'roll', { stock: 'stock:ilford hp5 plus', status: 'loaded', format: '35mm', camera: 'cam' }, at); }
      else d.from(ds[rnd(3)]);
    }
    for (let i = 0; i < 4; i++) all(...ds);
    alike(...ds);
    const before = JSON.stringify(ds[0].log.json(0).items);
    all(...ds);
    assert.equal(JSON.stringify(ds[0].log.json(0).items), before, 'it comes to rest');
    for (const d of ds) assert.equal(JSON.stringify(d.log.json(0).items), before);
  }
});

// MARK: Two computers' libraries

const pair = async () => {
  const out = [];
  for (const n of ['One', 'Two']) { const c = await makeApp(); const s = new Shared(c.db); s.open(n); out.push(Object.assign(c, { s })); }
  return out;
};
const share = (...cs) => { for (let i = 0; i < 2; i++) for (const c of cs) c.s.take(cs.filter((o) => o !== c).map((o) => { o.s.note(); return SharedLog.unpack(SharedLog.pack(o.s.log.json())); })); };
const rows = (c, sql) => c.db.prepare(sql).all().map((r) => ({ ...r }));
const FRAMES = 'SELECT f.number, f.aperture, f.notes, f.client_id, l.name AS lens, r.code FROM frame f JOIN film_roll r ON r.id = f.roll_id LEFT JOIN lens l ON l.id = f.lens_id ORDER BY r.code, f.number';
const ROLLS = 'SELECT r.code, r.status, r.storage, r.loaded_on, s.name AS film, c.name AS camera FROM film_roll r JOIN film_stock s ON s.id = r.stock_id LEFT JOIN camera c ON c.id = r.camera_id ORDER BY r.code, r.storage, s.name';

test('two libraries become one', async () => {
  const [a, b] = await pair();
  const stock = (c, name) => c.db.prepare('SELECT id FROM film_stock WHERE name = ?').pluck().get(name);
  for (const [c, film] of [[a, 'HP5 Plus'], [b, 'Portra 400']]) {
    c.lens = (await c.call('POST', '/api/lenses', { name: 'Summicron 50', max_aperture: 2 })).body;
    c.cam = (await c.call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm', default_lens_id: c.lens.id })).body;
    await c.call('POST', '/api/rolls/purchase', { stock_id: stock(c, film), format: '35mm', exposures: 36, qty: 2, storage: 'Fridge' });
    const roll = c.db.prepare('SELECT id FROM film_roll ORDER BY id').pluck().get();
    assert.equal((await c.call('POST', `/api/rolls/${roll}/load`, { camera_id: c.cam.id })).status, 200);
    c.roll = roll;
    for (const n of [1, 2]) assert.equal((await c.call('POST', `/api/rolls/${roll}/frames`, { number: n, aperture: 8, lens_id: c.lens.id })).status, 201);
  }
  share(a, b);
  assert.deepEqual(rows(a, ROLLS), rows(b, ROLLS));
  assert.deepEqual(rows(a, FRAMES), rows(b, FRAMES));
  assert.deepEqual([rows(a, 'SELECT * FROM camera').length, rows(b, 'SELECT * FROM lens').length, rows(a, ROLLS).length, rows(b, FRAMES).length], [1, 1, 4, 4]);
  assert.equal(new Set(rows(a, "SELECT code FROM film_roll WHERE status = 'loaded'").map((r) => r.code)).size, 2);
  assert.equal(rows(a, "SELECT id FROM film_roll WHERE status = 'loaded' AND camera_id IS NOT NULL").length, 1);
  // At rest: nothing more to say.
  assert.deepEqual([a.s.note(), b.s.note()], [false, false]);

  // A deletion, a change and an undo.
  const f = a.db.prepare('SELECT id FROM frame WHERE roll_id = ? AND number = 1').pluck().get(a.roll);
  await a.call('PATCH', `/api/frames/${f}`, { notes: 'Changed on one' });
  const loaded = rows(b, FRAMES).length;
  b.db.prepare('DELETE FROM frame WHERE client_id = (SELECT client_id FROM frame WHERE number = 2 LIMIT 1)').run();
  share(a, b);
  assert.deepEqual(rows(a, FRAMES), rows(b, FRAMES));
  assert.equal(rows(a, FRAMES).length, loaded - 1);
  assert.ok(rows(b, FRAMES).some((r) => r.notes === 'Changed on one'));
  await Promise.all([a.app.close(), b.app.close()]);
});

test('a roll with scans here isn\'t deleted by another device, and an id used again is a new item', async () => {
  const [a, b] = await pair();
  const stock = a.db.prepare("SELECT id FROM film_stock WHERE name = 'HP5 Plus'").pluck().get();
  await a.call('POST', '/api/rolls/purchase', { stock_id: stock, format: '35mm', exposures: 36, qty: 2 });
  share(a, b);
  const [r1, r2] = a.db.prepare('SELECT id FROM film_roll ORDER BY id').pluck().all();
  a.db.prepare("INSERT INTO scan_file (roll_id, path) VALUES (?, 'x.jpg')").run(r1);
  b.db.prepare('DELETE FROM film_roll').run();
  share(a, b);
  assert.deepEqual([rows(a, 'SELECT id FROM film_roll').length, rows(b, 'SELECT id FROM film_roll').length], [1, 1]);
  await a.call('POST', '/api/rolls/purchase', { stock_id: stock, format: '120', exposures: 12, qty: 1 });
  assert.equal(a.db.prepare('SELECT MAX(id) FROM film_roll').pluck().get(), r2, 'the id is used again');
  share(a, b);
  assert.deepEqual(rows(b, 'SELECT format FROM film_roll ORDER BY format').map((r) => r.format), ['120', '35mm']);
  await Promise.all([a.app.close(), b.app.close()]);
});

test('the cases the phone apps are tested with are up to date', async () => {
  const { default: fs } = await import('node:fs');
  for (const c of JSON.parse(fs.readFileSync(new URL('../../scripts/sync-cases.json', import.meta.url)))) {
    const log = new SharedLog('d', 'd');
    for (const l of [...c.logs].reverse()) log.join(l);
    assert.deepEqual(log.json().items, c.joined);
    const v = log.view();
    assert.deepEqual([Object.fromEntries(v.items), Object.fromEntries(v.into), Object.fromEntries(v.settled)], [c.view.items, c.view.into, c.view.settled]);
    log.note(new Map(Object.entries(c.change.local)), c.change.gone, c.change.at);
    assert.deepEqual(log.json().items, c.changed);
  }
});
