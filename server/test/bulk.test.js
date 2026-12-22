import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { makeApp, fujiScan } from './helpers.js';
import { readFolderName } from '../src/foldername.js';
import { PreviewQueue } from '../src/routes/files.js';

let ctx, stocks, m4;
const get = async (u) => (await ctx.call('GET', u)).body;
const film = (id) => { const s = stocks.find((x) => x.id === id); return s && `${s.manufacturer} ${s.name}`; };
const finished = async (id) => {
  for (let i = 0; i < 200; i++) {
    const j = (await get('/api/activity')).find((x) => x.id === id);
    if (j.state !== 'running') return j;
    await new Promise((f) => setTimeout(f, 25));
  }
  throw new Error('still running');
};
const scans = async (dir, n) => { for (let i = 1; i <= n; i++) await fujiScan(path.join(dir, `S${i}.jpg`)); };

before(async () => {
  ctx = await makeApp();
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  stocks = await get('/api/stocks');
  m4 = (await ctx.call('POST', '/api/cameras', { name: 'Leica M4', make: 'Leica', model: 'M4', format: '35mm' })).body;
});
after(async () => { await ctx.app.close(); });

test('folder names say the lab, camera and film', () => {
  const k = { stocks, cameras: [m4, { id: 99, name: 'Leica M6' }], labs: ['Sunny16 Lab PH'], rolls: [{ id: 9, code: '2026-003' }] };
  const read = (n) => readFolderName(n, k);
  const a = read('25 - Sunny16 Lab PH - Leica M4 - Agfa 200');
  assert.deepEqual([a.lab, a.camera_id, film(a.stock_id), a.stock_sure], ['Sunny16 Lab PH', m4.id, 'Agfa Vista 200', false], 'Agfa made more than one 200, so it needs a check');
  assert.equal(read('7 - Sunny 16 Lab PH - Ultramax 400').lab, 'Sunny16 Lab PH', 'spelled as before');
  const b = read('12 - Hillvale - Contax T2 - HP5+');
  assert.deepEqual([b.lab, b.camera_id, b.camera_text, film(b.stock_id), b.stock_sure], ['Hillvale', undefined, 'Contax T2', 'Ilford HP5 Plus', true]);
  assert.equal(read('2026-003 - Portra 400').roll_id, 9);
  assert.deepEqual([read('2026-03-04 HP5').loaded_on, read('2025').year, read('Portra 400 120').format], ['2026-03-04', '2025', '120']);
  const c = read('2025 - Tri-X 400 - Leica');
  assert.deepEqual([c.camera_id, c.lab], [undefined, undefined], 'two Leicas: neither guessed, and not a lab');
  for (const n of ['luke', 'laneways', '2026', '']) assert.equal(read(n).stock_id ?? read(n).stock_text, undefined, n);
});

test('folders already in the library are filed together, keeping their names', async () => {
  await scans(path.join(ctx.photos, 'luke', '1 - Sunny16 Lab PH - Leica M4 - Portra 400'), 2);
  await scans(path.join(ctx.photos, 'luke', '2 - Hillvale - Leica M4 - HP5'), 3);
  const { items } = (await ctx.call('POST', '/api/library/bulk/preview', {})).body;
  assert.deepEqual(items.map((i) => [i.path, i.images, i.guess.lab, i.guess.camera_id, film(i.guess.stock_id)]), [
    ['luke/1 - Sunny16 Lab PH - Leica M4 - Portra 400', 2, 'Sunny16 Lab PH', m4.id, 'Kodak Portra 400'],
    ['luke/2 - Hillvale - Leica M4 - HP5', 3, 'Hillvale', m4.id, 'Ilford HP5 Plus'],
  ]);
  const body = { items: [...items, { path: 'luke/gone', name: 'gone', images: 1, guess: { ...items[0].guess } }].map(({ guess, ...i }) => ({ ...i, lab: guess.lab, scanned_by: guess.lab,
    new_roll: { stock_id: guess.stock_id, camera_id: guess.camera_id, format: guess.format, year: '2024' } })) };
  const r = await ctx.call('POST', '/api/library/bulk', body);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const job = await finished(r.body.id);
  assert.deepEqual([job.state, job.detail, job.result.ok.map((x) => [x.code, x.scans])], ['done', "Imported 2 folders, 1 couldn't be imported", [['2024-001', 2], ['2024-002', 3]]]);
  assert.equal(job.result.failed[0].name, 'gone');
  const roll = (await get('/api/rolls')).find((x) => x.code === '2024-001');
  assert.deepEqual([roll.lab, roll.scanned_by, roll.camera_name, roll.status, roll.folder], ['Sunny16 Lab PH', 'Sunny16 Lab PH', 'Leica M4', 'scanned', items[0].path]);
  assert.equal((await get('/api/rolls')).length, 2, 'nothing left from the one that failed');
  assert.deepEqual((await get('/api/library')).unlinked, []);
});

test('a folder of folders from outside is copied, one roll each', async () => {
  const src = path.join(ctx.tmp, 'Downloads', 'Rolls');
  await scans(path.join(src, '3 - Hillvale - Leica M4 - Gold 200', 'JPEG'), 3);
  await scans(path.join(src, '3 - Hillvale - Leica M4 - Gold 200', 'TIFF'), 1);
  await scans(path.join(src, '4 - Hillvale - Leica M4 - Ektar 100'), 1);
  const { items } = (await ctx.call('POST', '/api/library/bulk/preview', { source: src })).body;
  assert.deepEqual(items.map((i) => [i.name, i.folder, i.images, i.others, film(i.guess.stock_id)]), [
    ['3 - Hillvale - Leica M4 - Gold 200', '3 - Hillvale - Leica M4 - Gold 200/JPEG', 3, 1, 'Kodak Gold 200'],
    ['4 - Hillvale - Leica M4 - Ektar 100', '4 - Hillvale - Leica M4 - Ektar 100', 1, 0, 'Kodak Ektar 100'],
  ]);
  const send = (extra) => ctx.call('POST', '/api/library/bulk', { source: src, into: 'luke', items: items.map(({ guess, ...i }) => ({ ...i, new_roll: { stock_id: guess.stock_id, format: '35mm' } })), ...extra });
  const job = await finished((await send()).body.id);
  assert.deepEqual(job.result.ok.map((x) => x.folder), items.map((i) => `luke/${i.name}`));
  assert.ok(fs.existsSync(path.join(ctx.photos, 'luke', items[0].name, 'S3.jpg')));
  assert.ok(fs.existsSync(path.join(src, items[0].folder, 'S3.jpg')), 'the source is left alone');
  const out = await finished((await send({ into: '../out' })).body.id);
  assert.deepEqual([out.state, out.result.ok.length], ['failed', 0]);
  assert.ok(!fs.existsSync(path.join(ctx.tmp, 'out')), 'never outside the photos folder');
  await new Promise((f) => setTimeout(f, 20));
  assert.equal((await ctx.call('POST', '/api/library/bulk', { items: [{ path: 'x', new_roll: {} }] })).status, 400);
});

test('only two previews are made at once: newest first, prepared ones last, and none for a page that has gone', async () => {
  const q = new PreviewQueue(2), order = [];
  let most = 0, now = 0;
  const job = (n, opts) => q.add(async () => { most = Math.max(most, ++now); order.push(n); await new Promise((f) => setTimeout(f, 5)); now--; }, opts);
  const all = await Promise.all([job('later', { later: true }), job('a'), job('b'), job('gone', { gone: () => true }), job('c')]);
  assert.equal(most, 2);
  assert.deepEqual(order, ['later', 'a', 'c', 'b']);
  assert.deepEqual(all, [true, true, true, false, true]);
});

test('scans still in the cloud are downloaded before their previews, without holding up the others', async () => {
  const c = await makeApp();
  await c.call('PUT', '/api/settings', { photos_dir: c.photos });
  const dir = path.join(c.photos, 'cloud');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.jpg'), '');
  fs.truncateSync(path.join(dir, 'a.jpg'), 5e6); // a size but no space on disk, like a file that isn't downloaded
  await fujiScan(path.join(dir, 'b.jpg'));
  const film = (await c.call('GET', '/api/stocks')).body[0];
  const r = await c.call('POST', '/api/library/import', { in_place: 'cloud', new_roll: { stock_id: film.id, format: '35mm' } });
  assert.equal(r.status, 201, r.body.error);
  let job;
  const details = new Set();
  for (let i = 0; i < 400 && job?.state !== 'done'; i++) {
    job = (await c.call('GET', '/api/activity')).body.find((j) => j.label === 'Making previews');
    details.add(job?.detail);
    await new Promise((f) => setTimeout(f, 5));
  }
  assert.deepEqual([job.done, job.detail], [2, "Previews ready. 1 file couldn't be read."]);
  assert.ok(details.has('Waiting for 1 to download from the cloud'), [...details].join());
  await c.app.close();
});

test('an edited TIFF with a lot of extra data in it still gets a preview', async () => {
  const c = await makeApp();
  await c.call('PUT', '/api/settings', { photos_dir: c.photos });
  await sharp({ create: { width: 60, height: 40, channels: 3, background: '#884422' } })
    .withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><a>${'x'.repeat(60e6)}</a></x:xmpmeta>`).tiff().toFile(path.join(c.photos, 'edit.tif'));
  assert.equal((await c.call('GET', '/api/fs/preview?path=edit.tif')).status, 200);
  await c.app.close();
});
