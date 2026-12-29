import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, fujiScan, readTags } from './helpers.js';
import { today } from '../src/film.js';
import { Database } from '../src/sqlite.js';
import { migrate } from '../src/db.js';
import { migrations } from '../src/migrations.js';

let ctx, hp5, camA, camB, compact, lensA;
const day = (n) => { const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const buy = async (o = {}) => (await ctx.call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1, ...o })).body;
const load = async (roll, cam) => (await ctx.call('POST', `/api/rolls/${roll.id}/load`, { camera_id: cam.id })).body;
const detail = async (id) => (await ctx.call('GET', `/api/rolls/${id}`)).body;
const step = (id, to, extra) => ctx.call('POST', `/api/rolls/${id}/status`, { to, ...extra });

before(async () => {
  ctx = await makeApp();
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  hp5 = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name.startsWith('HP5'));
  lensA = (await ctx.call('POST', '/api/lenses', { name: 'Nikkor 50', focal_mm: 50 })).body;
  camA = (await ctx.call('POST', '/api/cameras', { name: 'Nikon FM2', format: '35mm', default_lens_id: lensA.id })).body;
  camB = (await ctx.call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm' })).body;
  compact = (await ctx.call('POST', '/api/cameras', { name: 'Olympus XA2', format: '35mm', log_mode: 'roll_only' })).body;
});
after(async () => { await ctx.app.close(); });

test('a roll moved between cameras writes the right camera to each scan', async () => {
  const [r] = await buy();
  await load(r, camA);
  for (let n = 1; n <= 11; n++) await ctx.call('POST', `/api/rolls/${r.id}/frames`, { number: n });
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/move`, { camera_id: null })).body.camera_id, null);
  const loadable = (await ctx.call('GET', `/api/cameras/${camB.id}/loadable`)).body;
  assert.equal(loadable[0].id, r.id, 'a part-shot roll is offered first');
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/move`, { camera_id: camB.id })).status, 200);
  assert.deepEqual((await detail(r.id)).cameras.map((c) => [c.camera_name, c.start_frame]), [['Nikon FM2', 1], ['Leica M4', 12]]);
  assert.equal((await ctx.call('DELETE', `/api/cameras/${camA.id}`)).status, 409, 'an earlier camera is still in use');
  await step(r.id, 'exposed'); await step(r.id, 'developed');

  for (const n of [11, 12]) await fujiScan(path.join(ctx.photos, 'swap', `S${n}.jpg`));
  await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'swap', offset: 10 });
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/exif/write`)).body.failed, 0);
  const a = readTags(path.join(ctx.photos, 'swap', 'S11.jpg')), b = readTags(path.join(ctx.photos, 'swap', 'S12.jpg'));
  assert.deepEqual([a['IFD0:Model'], a['ExifIFD:LensModel']], ['FM2', 'Nikkor 50']);
  assert.deepEqual([b['IFD0:Model'], b['ExifIFD:LensModel']], ['M4', undefined], 'no default lens carried across bodies');

  // Correcting it afterwards, then back to one camera.
  await ctx.call('PUT', `/api/rolls/${r.id}/cameras`, { cameras: [{ camera_id: camA.id, start_frame: 1 }, { camera_id: camB.id, start_frame: 20 }] });
  assert.equal((await detail(r.id)).cameras[1].start_frame, 20);
  await ctx.call('PUT', `/api/rolls/${r.id}/cameras`, { cameras: [{ camera_id: camB.id, start_frame: 1 }] });
  assert.deepEqual([(await detail(r.id)).cameras, (await detail(r.id)).camera_id], [[], camB.id]);
});

test('roll-only rolls go to scanned without frames, and no exposure or time is invented', async () => {
  const [r] = await buy();
  assert.equal((await load(r, compact)).log_mode, 'roll_only');
  for (const to of ['exposed', 'developed']) await step(r.id, to);
  await fujiScan(path.join(ctx.photos, 'compact', 'C1.jpg'));
  await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'compact', mark_scanned: true });
  await ctx.call('POST', `/api/rolls/${r.id}/exif/write`);
  const t = readTags(path.join(ctx.photos, 'compact', 'C1.jpg'));
  assert.equal(t['IFD0:Model'], 'XA2');
  for (const k of ['ExifIFD:FNumber', 'ExifIFD:ExposureTime', 'ExifIFD:DateTimeOriginal', 'ExifIFD:CreateDate']) assert.equal(t[k], undefined, k);
  assert.equal(t['XMP-photoshop:DateCreated'], today().replaceAll('-', ':'), 'the day the roll was loaded, without a time');
  const n = (await detail(r.id)).frames.length;
  await ctx.call('PATCH', `/api/rolls/${r.id}`, { log_mode: 'frames' });
  assert.equal((await detail(r.id)).frames.length, n, 'switching modes keeps frames');
});

test('assumed values stay out of the file until confirmed', async () => {
  const [r] = await buy();
  await load(r, camA);
  const f = (await ctx.call('POST', `/api/rolls/${r.id}/frames`, { client_id: 'q1', aperture: 4, shutter: '1/250', lens_id: lensA.id, taken_at: '2026-12-20T10:00:00', assumed: 'lens_id,aperture,shutter' })).body;
  await fujiScan(path.join(ctx.photos, 'quick', 'Q1.jpg'));
  await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'quick' });
  const file = path.join(ctx.photos, 'quick', 'Q1.jpg');
  await ctx.call('POST', `/api/rolls/${r.id}/exif/write`);
  assert.equal(readTags(file)['ExifIFD:FNumber'], undefined);
  assert.equal(readTags(file)['ExifIFD:DateTimeOriginal'], '2026:12:20 10:00:00');
  assert.equal((await ctx.call('PATCH', `/api/frames/${f.id}`, { aperture: 5.6 })).body.assumed, 'lens_id,shutter', 'editing a value confirms it');
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: [f.id], set: { assumed: null } });
  await ctx.call('POST', `/api/rolls/${r.id}/exif/write`);
  assert.equal(readTags(file)['ExifIFD:FNumber'], 5.6);
  assert.equal(readTags(file)['ExifIFD:ExposureTime'], '1/250');
  await step(r.id, 'exposed');
});

test('a 75-frame half-frame roll can be logged, matched, tagged and renamed', async () => {
  const half = (await ctx.call('POST', '/api/cameras', { name: 'Olympus Pen', format: 'half_frame' })).body;
  const [r] = await buy({ format: 'half_frame', exposures: 72 });
  const code = (await load(r, half)).code;
  for (let n = 1; n <= 75; n++) await ctx.call('POST', `/api/rolls/${r.id}/frames`, { client_id: `h${n}`, notes: `frame ${n}` });
  await fujiScan(path.join(ctx.photos, 'half', 'H1.jpg'));
  for (let n = 2; n <= 75; n++) fs.copyFileSync(path.join(ctx.photos, 'half', 'H1.jpg'), path.join(ctx.photos, 'half', `H${n}.jpg`));
  const c = (await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'half' })).body;
  assert.deepEqual([c.saved, c.frames_created], [75, 0]);
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/exif/write`)).body.ok, 75);
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/rename`)).body.renamed, 75);
  assert.equal(readTags(path.join(ctx.photos, 'half', `${code}_75.jpg`))['XMP-dc:Description'], 'frame 75');
});

test('renaming never overwrites, moves sidecars, survives re-matching and can be undone', async () => {
  const [r] = await buy();
  const { code } = await load(r, camB);
  const dir = path.join(ctx.photos, 'ren');
  for (const n of [1, 2, 3]) { await fujiScan(path.join(dir, `D${n}.jpg`)); fs.writeFileSync(path.join(dir, `D${n}.xmp`), `side ${n}`); }
  fs.writeFileSync(path.join(dir, 'D3.jpg.xmp'), 'darktable 3');
  await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'ren' });
  fs.writeFileSync(path.join(dir, `${code}_02.jpg`), 'someone else\'s file');
  const p = (await ctx.call('GET', `/api/rolls/${r.id}/rename`)).body.items;
  assert.deepEqual(p.map((i) => i.ok), [true, false, true]);
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/rename`)).status, 409);
  assert.ok(fs.existsSync(path.join(dir, 'D1.jpg')), 'nothing was renamed');
  fs.rmSync(path.join(dir, `${code}_02.jpg`));
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/rename`)).body.renamed, 3);
  assert.equal(fs.readFileSync(path.join(dir, `${code}_03.xmp`), 'utf8'), 'side 3');
  assert.equal(fs.readFileSync(path.join(dir, `${code}_03.jpg.xmp`), 'utf8'), 'darktable 3');

  // Shift every frame by one: _01 → _02 while _02 is itself moving.
  const files = (await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'ren', offset: 1 })).body;
  assert.equal(files.saved, 3);
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/rename`)).body.renamed, 3);
  assert.equal(fs.readFileSync(path.join(dir, `${code}_04.xmp`), 'utf8'), 'side 3');
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/rename/undo`)).body.renamed, 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['D1.jpg', 'D1.xmp', 'D2.jpg', 'D2.xmp', 'D3.jpg', 'D3.jpg.xmp', 'D3.xmp']);
  assert.equal(fs.readFileSync(path.join(dir, 'D3.xmp'), 'utf8'), 'side 3');
  await step(r.id, 'exposed');
});

test('bulk edit sets only what changed, appends notes, and frames can be added without scans', async () => {
  const [r] = await buy();
  await load(r, camB);
  assert.equal((await ctx.call('POST', `/api/rolls/${r.id}/frames/range`, { from: 1, to: 5 })).body.created, 5);
  let fs5 = (await detail(r.id)).frames;
  await ctx.call('PATCH', `/api/frames/${fs5[0].id}`, { notes: 'keep me' });
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: fs5.map((f) => f.id), set: { filter: 'Yellow, ND', taken_at: '1998-07-04' }, append_notes: 'Skye' });
  fs5 = (await detail(r.id)).frames;
  assert.deepEqual([fs5[0].notes, fs5[1].notes, fs5[4].filter, fs5[4].taken_at], ['keep me\nSkye', 'Skye', 'Yellow, ND', '1998-07-04']);
  await fujiScan(path.join(ctx.photos, 'bulk', 'B1.jpg'));
  await ctx.call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: 'bulk' });
  await ctx.call('POST', `/api/rolls/${r.id}/exif/write`);
  const t = readTags(path.join(ctx.photos, 'bulk', 'B1.jpg'));
  assert.ok(t['XMP-dc:Subject'].includes('filter:ND'));
  assert.equal(t['XMP-photoshop:DateCreated'], '1998:07:04');
  assert.equal(t['ExifIFD:DateTimeOriginal'], undefined, 'a date without a time isn\'t given one');
  await step(r.id, 'exposed');
});

test('stars and flags are written on their own, and an unrated file keeps its own stars', async () => {
  const file = path.join(ctx.photos, 'swap', 'S11.jpg');
  const get = async () => {
    const scans = (await ctx.call('GET', '/api/library/folder?path=swap')).body.images.map((i) => i.scan);
    const onSheet = (await ctx.call('GET', `/api/rolls/${scans[0].roll_id}`)).body.scans;
    for (const x of scans) assert.equal(onSheet.find((o) => o.id === x.id).rating_pending, x.rating_pending, 'the contact sheet agrees');
    return scans;
  };
  let [a, b] = await get();
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: [a.frame_id], set: { rating: 4, flag: 1 } });
  [a, b] = await get();
  assert.deepEqual([a.rating_pending, b.rating_pending], [true, false]);
  assert.equal((await ctx.call('POST', '/api/scans/write-ratings', { scan_ids: [a.id, b.id] })).body.ok, 1);
  const t = readTags(file);
  assert.deepEqual([t['XMP-xmp:Rating'], String(t['XMP-xmpDM:Pick'])], [4, '1']);
  assert.equal(t['IFD0:Model'], 'FM2', 'other tags are untouched');
  assert.equal((await get())[0].rating_pending, false);
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: [a.frame_id], set: { rating: 0 } });
  assert.equal((await get())[0].rating_pending, true);
  await ctx.call('POST', '/api/scans/write-ratings', { scan_ids: [a.id] });
  assert.equal(readTags(file)['XMP-xmp:Rating'], 0);
  assert.equal((await ctx.call('POST', '/api/frames/bulk', { frame_ids: [a.frame_id], set: { rating: 9 } })).status >= 400, true);
});

test('reminders: film you use that runs low, and film about to expire', async () => {
  const low = async (kind) => (await ctx.call('GET', '/api/reminders')).body.filter((r) => r.kind === kind).map((r) => r.text);
  assert.ok((await low('low')).includes('No rolls of Ilford HP5 Plus left (35mm)'));
  await buy({ qty: 2, expires_on: day(30) });
  await buy({ expires_on: day(-3000) });
  assert.ok(!(await low('low')).some((t) => t.includes('35mm')), 'three left is fine');
  assert.deepEqual(await low('expiring'), [`2 rolls of Ilford HP5 Plus expire on ${day(30)}`]);
  assert.deepEqual(await low('expired'), [], 'long-expired film is there on purpose');
  await ctx.call('PATCH', `/api/stocks/${hp5.id}`, { low_at: 3 });
  assert.ok((await low('low')).includes('3 rolls of Ilford HP5 Plus left (35mm)'));
  await ctx.call('PATCH', `/api/stocks/${hp5.id}`, { low_at: 0 });
  assert.deepEqual(await low('low'), []);
  await ctx.call('PUT', '/api/settings', { expiry_days: 10 });
  assert.deepEqual(await low('expiring'), []);
  assert.equal((await ctx.call('PUT', '/api/settings', { low_stock_at: 'x' })).status, 400);
});

test('a reminder marked as not needed stays away until the film runs out again', async () => {
  const c = await makeApp();
  const call = async (...a) => (await c.call(...a)).body;
  const film = (await call('GET', '/api/stocks'))[0];
  const camera = await call('POST', '/api/cameras', { name: 'A', format: '35mm' });
  const purchase = (qty) => call('POST', '/api/rolls/purchase', { stock_id: film.id, format: '35mm', exposures: 36, qty });
  const shoot = async (rolls) => { for (const r of rolls) { await call('POST', `/api/rolls/${r.id}/load`, { camera_id: camera.id }); await call('POST', `/api/rolls/${r.id}/status`, { to: 'exposed' }); } };
  const left = async () => (await call('GET', '/api/reminders')).map((r) => r.left);
  const rolls = await purchase(3);
  await shoot(rolls.slice(0, 2));
  const [r] = await call('GET', '/api/reminders');
  assert.equal(r.left, 1);
  const { about } = await call('POST', '/api/reminders/hide', { key: r.key });
  assert.deepEqual(await left(), []);
  await shoot(rolls.slice(2));
  assert.deepEqual(await left(), [], 'the last roll being used is not news');
  assert.equal((await call('GET', '/api/reminders/hidden')).count, 1);
  await call('POST', '/api/reminders/hide', { key: about, hidden: false });
  assert.deepEqual(await left(), [0]);
  await call('POST', '/api/reminders/hide', { key: (await call('GET', '/api/reminders'))[0].key });
  const more = await purchase(5);
  assert.deepEqual(await left(), []);
  await shoot(more);
  assert.deepEqual(await left(), [0], 'bought again and used up');
  assert.equal((await c.call('POST', '/api/reminders/hide', { key: 'nope' })).status, 404);
  await c.app.close();
});

test('stats and film comparison follow the camera each frame was shot with', async () => {
  const c2 = await makeApp();
  const film = (await c2.call('GET', '/api/stocks')).body[0];
  const cams = [];
  for (const name of ['A', 'B']) cams.push((await c2.call('POST', '/api/cameras', { name, format: '35mm' })).body);
  const [r1, r2] = (await c2.call('POST', '/api/rolls/purchase', { stock_id: film.id, format: '35mm', exposures: 36, qty: 2, unit_price_cents: 1000 })).body;
  await c2.call('POST', `/api/rolls/${r1.id}/load`, { camera_id: cams[0].id, date: '2024-05-01T10:00:00' });
  await c2.call('POST', `/api/rolls/${r1.id}/frames/range`, { from: 1, to: 10 });
  await c2.call('POST', `/api/rolls/${r1.id}/move`, { camera_id: cams[1].id, start_frame: 8 });
  await c2.call('POST', `/api/rolls/${r1.id}/status`, { to: 'exposed' });
  await c2.call('POST', `/api/rolls/${r2.id}/load`, { camera_id: cams[0].id, date: '2026-05-01T10:00:00' });
  await c2.call('POST', `/api/rolls/${r2.id}/frames`, {});
  const s = (await c2.call('GET', '/api/stats')).body;
  assert.deepEqual(s.years.map((y) => [y.year, y.rolls]), [['2024', 1], ['2025', 0], ['2026', 1]]);
  assert.equal(s.totals.cost_cents, 2000);
  assert.equal(s.totals.cost_per_frame_cents, 100, 'the roll still in the camera is left out');
  assert.deepEqual(s.cameras.map((c) => [c.name, c.count]), [['A', 2], ['B', 1]]);
  assert.equal(s.months, null, 'months only make sense for one year');
  const latest = (await c2.call('GET', '/api/stats?year=latest')).body;
  assert.equal(latest.year, '2026');
  assert.deepEqual(latest.months.filter((m) => m.rolls), [{ month: 5, rolls: 1, frames: 1 }]);
  assert.equal(latest.months.length, 12);
  const g = (await c2.call('GET', `/api/compare?stock_id=${film.id}&by=camera`)).body.groups;
  assert.deepEqual(g.map((x) => [x.label, x.frames]), [['A', 8], ['B', 3]]);
  await c2.app.close();
});

test('a finished roll can be put back in its camera (Undo)', async () => {
  const c2 = await makeApp();
  const cam = (await c2.call('POST', '/api/cameras', { name: 'A', format: '35mm' })).body;
  const film = (await c2.call('GET', '/api/stocks')).body[0];
  await c2.call('POST', '/api/rolls/purchase', { stock_id: film.id, format: '35mm', qty: 1 });
  const [r] = (await c2.call('GET', '/api/rolls')).body;
  await c2.call('POST', `/api/rolls/${r.id}/load`, { camera_id: cam.id });
  await c2.call('POST', `/api/rolls/${r.id}/status`, { to: 'exposed' });
  const back = (await c2.call('PATCH', `/api/rolls/${r.id}`, { status: 'loaded', camera_id: cam.id, finished_on: null, note: 'Undone' })).body;
  assert.deepEqual([back.status, back.camera_id, back.finished_on, back.cover_scan_id], ['loaded', cam.id, null, null]);
  assert.equal((await c2.call('GET', '/api/cameras/loaded')).body[0].roll.id, r.id);
  await c2.app.close();
});

test('map: frames with coordinates, and place names that can be pinned', async () => {
  const [r] = (await ctx.call('GET', '/api/rolls')).body.filter((x) => x.scan_count === 1);
  await ctx.call('PATCH', `/api/rolls/${r.id}`, { location: 'Isle of Skye' });
  const p = (await ctx.call('GET', '/api/map')).body.places.find((x) => x.place === 'Isle of Skye');
  assert.ok(p.frame_ids.length);
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: p.frame_ids, set: { lat: 57.3, lng: -6.2 } });
  const m = (await ctx.call('GET', '/api/map')).body;
  assert.ok(!m.places.some((x) => x.place === 'Isle of Skye'));
  assert.equal(m.frames.filter((f) => f.place === 'Isle of Skye').length, p.frame_ids.length);
});

test('a longer film list, added to older libraries without duplicates or bringing back deleted films', async () => {
  const c2 = await makeApp();
  const films = (await c2.call('GET', '/api/stocks')).body;
  assert.ok(films.length > 250);
  const key = (s) => `${s.manufacturer} ${s.name}`.toLowerCase();
  assert.equal(new Set(films.map(key)).size, films.length);
  assert.ok(films.every((s) => s.box_iso > 0));

  const db = new Database(':memory:');
  db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP)');
  for (const m of migrations.filter((x) => x.version < 4)) { db.exec(m.sql); db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(m.version); }
  // An older library: a film typed in by hand, and Gold 200 deleted from the first list.
  db.prepare("INSERT INTO film_stock (manufacturer, name, box_iso, type, process) VALUES ('kodak', 'proimage 100', 80, 'colour_neg', 'C-41')").run();
  migrate(db);
  const after = db.prepare('SELECT * FROM film_stock').all();
  assert.deepEqual(after.filter((s) => key(s) === 'kodak proimage 100').map((s) => s.box_iso), [80]);
  assert.ok(!after.some((s) => key(s) === 'kodak gold 200'));
  assert.ok(after.some((s) => key(s) === 'fujifilm superia x-tra 400'));
});
