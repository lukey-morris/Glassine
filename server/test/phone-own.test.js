// What was added on the phone without a computer, arriving here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeApp } from './helpers.js';
import { applyOps, phoneState } from '../src/sync/ops.js';
import { FILE, text } from '../../scripts/ios-films.js';

let ctx, m4;
const push = (...ops) => applyOps(ctx.app, ctx.db, ops);
const get = async (url) => (await ctx.call('GET', url)).body;

before(async () => {
  ctx = await makeApp();
  m4 = (await ctx.call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm', serial: '77' })).body;
});
after(async () => { await ctx.app.close(); });

const library = [
  { id: 'l1', type: 'add', kind: 'lenses', own_id: -1, name: '50mm f/2', max_aperture: 2, serial: null, archived: null, only: 1 },
  { id: 'c1', type: 'add', kind: 'cameras', own_id: -2, name: 'leica m4', format: '35mm', default_lens_id: 'l1', log_mode: 'frames', serial: null, archived: null, only: 1 },
  { id: 'c2', type: 'add', kind: 'cameras', own_id: -3, name: 'XA', format: '35mm', default_lens_id: null, log_mode: 'frames', serial: 'A1', archived: 1, only: 0 },
  { id: 's1', type: 'add', kind: 'stocks', own_id: -4, manufacturer: 'Ilford', name: 'HP5 Plus', box_iso: 400, film_type: 'bw', process: 'BW' },
  { id: 's2', type: 'add', kind: 'stocks', own_id: -5, manufacturer: 'Homemade', name: 'Mix', box_iso: 50, film_type: 'bw', process: 'BW' },
  { id: 'b1', type: 'barcode', barcode: '4006381333931', stock_id: 's1', format: '35mm', exposures: 36, pack: 4 },
  { id: 'r1', type: 'roll', own_id: -6, stock_id: 's1', format: '35mm', exposures: 36, status: 'developed', camera_id: 'c1', shot_iso: 800, loaded_on: '2025-03-01T10:00:00', finished_on: '2025-03-04T10:00:00', returned_on: '2025-03-20', lab: 'Hillvale',
    price_cents: 1000, dev_cost_cents: 800, purchased_on: '2025-02-01', expires_on: null, storage: 'fridge', sent_on: null, log_mode: 'frames', cameras: 'c2:1,c1:2' },
  { id: 'f1', type: 'frame', roll_id: 'r1', stock_id: 's1', client_id: 'own-1', number: 1, lens_id: 'l1', aperture: 4, shutter: '1/60', lat: -37.8, lng: 145, taken_at: '2025-03-01T11:00:00', assumed: null },
  { id: 'f2', type: 'frame', roll_id: 'r1', stock_id: 's1', client_id: 'own-2', number: 2, lens_id: 'l1', aperture: null },
  { id: 'e1', type: 'exposure', roll_id: 'r1', stock_id: 's1', client_id: 'own-e', number: 2, lens_id: 'l1', aperture: 8 },
  { id: 'r2', type: 'roll', own_id: -7, stock_id: 's2', format: '35mm', exposures: null, status: 'loaded', camera_id: 'c1', shot_iso: 50, loaded_on: '2025-04-01T10:00:00', log_mode: 'frames', cameras: null },
  { id: 'r3', type: 'roll', own_id: -8, stock_id: 's1', format: '35mm', exposures: 36, status: 'in_stock', camera_id: null, storage: 'fridge', log_mode: 'frames' },
];

test('a whole library from the phone arrives once, and uses what is here already', async () => {
  assert.equal(phoneState(ctx.db).adds, 1);
  const results = await push(...library);
  assert.deepEqual(results.filter((r) => !r.ok), []);
  const made = Object.fromEntries(results.map((r) => [r.id, r.made]));
  assert.equal(made.c1, m4.id, 'the same Leica, though only one side has its serial number');
  assert.equal(made.s1, (await get('/api/stocks')).find((s) => s.name === 'HP5 Plus').id);
  assert.deepEqual((await push(...library)).map((r) => r.made), results.map((r) => r.made), 'sent again');

  const cameras = await get('/api/cameras');
  assert.deepEqual(cameras.map((c) => [c.name, c.serial, c.archived, c.default_lens_id]), [['Leica M4', '77', 0, made.l1], ['XA', 'A1', 1, null]]);
  const roll = await get(`/api/rolls/${made.r1}`);
  assert.deepEqual([roll.code, roll.status, roll.lab, roll.shot_iso, roll.cost_cents], ['2025-001', 'developed', 'Hillvale', 800, 1800]);
  assert.deepEqual(roll.cameras.map((c) => [c.camera_name, c.start_frame]), [['XA', 1], ['Leica M4', 2]]);
  assert.deepEqual(roll.frames.map((f) => [f.number, f.lens_name, f.aperture, f.lat]), [[1, '50mm f/2', 4, -37.8], [2, '50mm f/2', null, null]]);
  assert.equal(roll.frames[1].exposures[0].aperture, 8);
  assert.equal((await get('/api/rolls')).length, 3);
  assert.equal(phoneState(ctx.db).loaded[0].film, 'Homemade Mix');
  assert.equal((await get('/api/barcodes/4006381333931')).film.pack, 4);
});

test('later changes can still use the name of the change that added a roll', async () => {
  const [r] = await push({ id: 'x1', type: 'finish', roll_id: 'r2', stock_id: 's2', date: '2025-04-09T10:00:00' });
  assert.ok(r.ok, r.error);
  const [lost] = await push({ id: 'x2', type: 'finish', roll_id: 'never', stock_id: 's2' });
  assert.match(lost.error, /couldn't be added/);
});

test('a roll whose camera has film here is kept as part-shot', async () => {
  const hp5 = (await get('/api/stocks')).find((s) => s.name === 'HP5 Plus').id;
  const roll = (id) => ({ id, type: 'roll', stock_id: hp5, format: '35mm', status: 'loaded', camera_id: m4.id, loaded_on: '2026-01-02T10:00:00', log_mode: 'frames' });
  const [a, b] = await push(roll('p1'), roll('p2'));
  assert.ok(a.ok && b.ok);
  const s = phoneState(ctx.db);
  assert.deepEqual([s.loaded.map((r) => r.id), s.parked.map((r) => r.id)], [[a.made], [b.made]]);
  assert.deepEqual((await get(`/api/rolls/${b.made}`)).cameras.map((c) => c.camera_name), ['Leica M4']);
});

test('two of the same camera stay two, and nothing odd gets in', async () => {
  const xa = (id, serial, only) => ({ id, type: 'add', kind: 'cameras', name: 'XA', format: '35mm', serial, only });
  const [one, two] = await push(xa('t1', 'a1', 0), xa('t2', null, 0));
  assert.notEqual(one.made, two.made);
  assert.equal((await get('/api/cameras')).filter((c) => c.name === 'XA').length, 2);
  const bad = await push({ id: 'n1', type: 'add', kind: 'settings', name: 'x' }, { id: 'n2', type: 'add', kind: 'cameras', name: 'Y', format: 'nope' }, { id: 'n3', type: 'roll', stock_id: 1, format: '35mm', status: 'gone' },
    { id: 'n4', type: 'roll', stock_id: 99999, format: '35mm', status: 'in_stock' }, { id: 'n5', type: 'roll', stock_id: 1, format: 'nope', status: 'in_stock' });
  assert.deepEqual(bad.map((r) => r.ok), [false, false, false, false, false]);
});

test('a roll is marked scanned from the phone, or arrives scanned', async () => {
  const hp5 = (await get('/api/stocks')).find((s) => s.name === 'HP5 Plus').id;
  const [a, b, c] = await push({ id: 'v1', type: 'status', roll_id: 'r1', stock_id: 's1', to: 'scanned', date: '2025-04-02' },
    { id: 'v2', type: 'roll', stock_id: hp5, format: '35mm', status: 'scanned', loaded_on: '2024-01-02T10:00:00', scanned_on: '2024-02-03', camera_id: m4.id, log_mode: 'frames' },
    { id: 'v3', type: 'status', roll_id: 'r3', stock_id: 's1', to: 'scanned', date: '2025-04-02' });
  assert.ok(a.ok && b.ok, a.error || b.error);
  assert.equal(c.ok, false, 'a roll still in stock');
  const one = (await get('/api/rolls?status=scanned')).map((r) => [r.code, r.scanned_on, r.lab]);
  assert.deepEqual(one, [['2025-001', '2025-04-02', 'Hillvale'], ['2024-001', '2024-02-03', null]]);
  assert.ok(!phoneState(ctx.db).developing.some((r) => r.status === 'scanned'));
});

test('gear is renamed from the phone', async () => {
  const [r] = await push({ id: 'g1', type: 'gear', kind: 'lenses', gear_id: 'l1', name: 'Summicron 50mm f/2', max_aperture: 2 });
  assert.ok(r.ok, r.error);
  assert.equal((await get('/api/lenses'))[0].name, 'Summicron 50mm f/2');
});

test('what a restored backup lost is added again when the phone repeats it', async () => {
  const id = Number(ctx.db.prepare("SELECT client_id FROM sync_op WHERE id = 'r3'").pluck().get());
  await ctx.call('DELETE', `/api/rolls/${id}`);
  const [r] = await push(library.at(-1));
  assert.ok(r.ok && r.made);
  assert.ok((await get(`/api/rolls/${r.made}`)).id);
});

test('the iPhone app has the same film list', () => {
  assert.equal(fs.readFileSync(FILE, 'utf8'), text, 'run node scripts/ios-films.js');
});
