import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeApp, fujiScan, readTags } from './helpers.js';
import { buildTags, sidecarTags } from '../src/tags.js';
import { applyOps, phoneState } from '../src/sync/ops.js';

let ctx, hp5, blad, lens;
const ok = async (...a) => { const r = await ctx.call(...a); assert.ok(r.status < 300, `${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const buy = async (o = {}) => (await ok('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '120', exposures: 12, qty: 1, ...o }))[0];
const load = (roll, cam, o = {}) => ctx.call('POST', `/api/rolls/${roll.id}/load`, { camera_id: cam.id, ...o });
const back = async (r) => (await ok('GET', `/api/rolls/${r.id}`)).back;
const inCamera = async (cam) => (await ok('GET', '/api/cameras/loaded')).find((c) => c.id === cam.id);

before(async () => {
  ctx = await makeApp();
  await ok('PUT', '/api/settings', { photos_dir: ctx.photos });
  hp5 = (await ok('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  lens = await ok('POST', '/api/lenses', { name: 'Planar 80mm f/2.8', focal_mm: 80, make: 'Zeiss', serial: 'L-1' });
  blad = await ok('POST', '/api/cameras', { name: 'Hasselblad 500C/M', format: '120', default_lens_id: lens.id, serial: 'B-1' });
});
after(async () => { await ctx.app.close(); });

test('a camera takes one roll, until it has film backs', async () => {
  const [a, b, c, d] = [await buy(), await buy(), await buy(), await buy()];
  assert.equal((await load(a, blad)).status, 200);
  assert.equal(await back(a), null);
  assert.equal((await load(b, blad)).status, 409);

  await ok('PATCH', `/api/cameras/${blad.id}`, { backs: 1 });
  assert.equal(await back(a), 'A', 'the roll already in it is in the first back');
  assert.equal((await load(b, blad)).body.back, 'B');
  assert.equal((await load(c, blad)).body.back, 'C');
  assert.deepEqual((await inCamera(blad)).rolls.map((r) => r.back), ['A', 'B', 'C']);

  const off = await ctx.call('PATCH', `/api/cameras/${blad.id}`, { backs: 0 });
  assert.equal(off.status, 409);
  assert.match(off.body.error, /take out the other rolls/);

  await ok('POST', `/api/rolls/${b.id}/status`, { to: 'exposed' });
  assert.equal(await back(b), 'B', 'a finished roll keeps the letter it had');
  assert.equal((await load(d, blad)).body.back, 'B', 'and the letter is free again');
  await ok('PATCH', `/api/rolls/${b.id}`, { status: 'loaded', camera_id: blad.id });
  assert.equal(await back(b), 'D', "undoing the finish doesn't take the letter back");

  await ok('POST', `/api/rolls/${c.id}/move`, { camera_id: null });
  assert.equal(await back(c), null, 'taken out part-shot');
  assert.equal((await ok('POST', `/api/rolls/${c.id}/move`, { camera_id: blad.id, start_frame: 1 })).back, 'C');
  await ok('POST', `/api/rolls/${c.id}/unload`);
  assert.equal(await back(c), null, 'back in stock');

  await ok('POST', `/api/rolls/${a.id}/frames`, { number: 1, taken_at: '2099-01-01T10:00:00' });
  assert.equal((await inCamera(blad)).roll.id, a.id, 'the one used last');

  for (const r of [b, d]) await ok('POST', `/api/rolls/${r.id}/status`, { to: 'exposed' });
  await ok('PATCH', `/api/cameras/${blad.id}`, { backs: 0 });
  assert.equal(await back(a), null);
  await ok('POST', `/api/rolls/${a.id}/status`, { to: 'exposed' });
});

test('a phone turns film backs on and loads them', async () => {
  const cam = await ok('POST', '/api/cameras', { name: 'Mamiya RB67', format: '120' });
  const [a, b] = [await buy({ exposures: 10 }), await buy({ exposures: 10 })];
  const push = (...ops) => applyOps(ctx.app, ctx.app.db, ops);
  const results = await push({ id: '00000000-0000-4000-8000-000000000001', type: 'load', roll_id: a.id, stock_id: hp5.id, camera_id: cam.id, date: '2025-12-30T10:00:00' },
    { id: '00000000-0000-4000-8000-000000000002', type: 'load', roll_id: b.id, stock_id: hp5.id, camera_id: cam.id },
    { id: '00000000-0000-4000-8000-000000000003', type: 'gear', kind: 'cameras', gear_id: cam.id, backs: 1 },
    { id: '00000000-0000-4000-8000-000000000004', type: 'load', roll_id: b.id, stock_id: hp5.id, camera_id: cam.id, back: 'B' },
    { id: '00000000-0000-4000-8000-000000000005', type: 'roll', stock_id: hp5.id, format: '120', exposures: 10, status: 'loaded', camera_id: cam.id, loaded_on: '2026-12-01T10:00:00' });
  assert.deepEqual(results.map((r) => r.ok), [true, false, true, true, true], JSON.stringify(results));
  const state = phoneState(ctx.app.db);
  assert.equal(state.backs, 1);
  assert.equal(state.cameras.find((c) => c.id === cam.id).backs, 1);
  assert.deepEqual((await inCamera(cam)).rolls.map((r) => r.back), ['A', 'B', 'C']);
  assert.match((await ok('GET', `/api/rolls/${a.id}`)).code, /25/, 'the code follows the year it was loaded');
});

test('serial numbers, lens make and 35mm equivalent are written to the scans and sidecars', async () => {
  const roll = await buy();
  await load(roll, blad);
  await ok('POST', `/api/rolls/${roll.id}/frames`, { number: 1 });
  for (const to of ['exposed', 'developed']) await ok('POST', `/api/rolls/${roll.id}/status`, { to });
  await fujiScan(path.join(ctx.photos, 'blad', 'S1.jpg'));
  await ok('POST', `/api/rolls/${roll.id}/scans/commit`, { folder: 'blad' });
  assert.equal((await ok('POST', `/api/rolls/${roll.id}/exif/write`)).failed, 0);
  const t = readTags(path.join(ctx.photos, 'blad', 'S1.jpg'));
  assert.deepEqual(['LensMake', 'LensSerialNumber', 'SerialNumber', 'FocalLengthIn35mmFormat'].map((k) => t[`ExifIFD:${k}`]), ['Zeiss', 'L-1', 'B-1', '44 mm']);
});

test('the 35mm equivalent needs to know the size of the frame', () => {
  const eq = (format, exposures, focal_mm, frameSize) => buildTags({ roll: { format, exposures }, lens: { focal_mm }, frameSize }).findLast((t) => t.tag === 'EXIF:FocalLengthIn35mmFormat').value;
  assert.deepEqual([eq('35mm', 36, 50), eq('120', 12, 80), eq('120', 12, 50), eq('120', 16, 75), eq('half_frame', 72, 28)], ['50', '44', '27', '47', '40']);
  assert.deepEqual([eq('120', 11, 80), eq('120', null, 80), eq('sheet', 1, 150), eq('35mm', 36, null)], ['', '', '', '']);
  assert.equal(eq('Minox', 50, 15, { width_mm: 11, height_mm: 8 }), '48');
  const side = sidecarTags(buildTags({ roll: { format: '120', exposures: 12 }, camera: { name: 'X', serial: 'B-1' }, lens }));
  const last = (tag) => side.findLast((t) => t.tag === tag)?.value;
  assert.deepEqual([last('XMP-exifEX:LensMake'), last('XMP-exifEX:LensSerialNumber'), last('XMP-aux:SerialNumber'), last('XMP-exif:FocalLengthIn35mmFormat')], ['Zeiss', 'L-1', 'B-1', '44']);
});

test('the shot log ends with both serial numbers', async () => {
  const res = await ctx.app.inject({ method: 'GET', url: `/api/export/shots.csv?camera=${blad.id}` });
  const [head, row] = res.body.trim().split('\r\n');
  assert.ok(head.endsWith('Scans,Camera serial,Lens serial'));
  assert.ok(row.endsWith('B-1,L-1'), row);
});
