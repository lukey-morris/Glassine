import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeApp, fujiScan, readTags } from './helpers.js';
import { Database } from '../src/sqlite.js';
import { migrate } from '../src/db.js';
import { migrations } from '../src/migrations.js';
import { parseFocus, parseApertures } from '../src/exposure.js';

let ctx, hp5, cam, lens;
const ok = async (...a) => { const r = await ctx.call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const newRoll = async (o = {}) => (await ok('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1, ...o }))[0];
const detail = (id) => ok('GET', `/api/rolls/${id}`);

before(async () => {
  ctx = await makeApp();
  await ok('PUT', '/api/settings', { photos_dir: ctx.photos });
  hp5 = (await ok('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  lens = await ok('POST', '/api/lenses', { name: 'Summicron 50', max_aperture: 2 });
  cam = await ok('POST', '/api/cameras', { name: 'Leica M4', format: '35mm', default_lens_id: lens.id });
});
after(async () => { await ctx.app.close(); });

test('updating keeps cameras linked to their rolls', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at DATETIME)');
  for (const m of migrations.filter((x) => x.version < 9)) { db.exec(m.sql); db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(m.version); }
  db.exec(`INSERT INTO film_stock VALUES (1, 'Ilford', 'HP5 Plus', 400, 'bw', 'BW', NULL, NULL);
    INSERT INTO camera (id, name, format, serial) VALUES (1, 'Pen F', 'half_frame', 'A1'), (2, 'Rolleiflex', '120', NULL);
    INSERT INTO film_roll (id, stock_id, format, status, camera_id) VALUES (1, 1, 'half_frame', 'loaded', 1);
    INSERT INTO roll_camera (roll_id, camera_id, start_frame) VALUES (1, 2, 1);
    INSERT INTO frame (id, roll_id, number) VALUES (5, 1, 1);
    INSERT INTO scan_file (roll_id, frame_id, path) VALUES (1, 5, 'a.jpg');`);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT id, name, format, serial FROM camera ORDER BY id').all().map((c) => ({ ...c })),
    [{ id: 1, name: 'Pen F', format: 'half_frame', serial: 'A1' }, { id: 2, name: 'Rolleiflex', format: '120', serial: null }]);
  assert.equal(db.prepare('SELECT camera_id FROM film_roll').pluck().get(), 1);
  assert.equal(db.prepare('SELECT camera_id FROM roll_camera').pluck().get(), 2);
  assert.equal(db.prepare('SELECT frame_id FROM scan_file').pluck().get(), 5);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a scan recipe is kept with the roll as it was, and written to the scans', async () => {
  const r = await ok('POST', '/api/recipes', { name: 'HP5 flat', stock_id: hp5.id, red: 80, green: 60, blue: 45, white: 0, camera: 'X-A3', lens: 'Micro-Nikkor 55mm f/2.8', aperture: 8, shutter: '1/60', iso: 200, notes: 'two\nlines' });
  assert.equal(r.text, 'HP5 flat; Red 80 / Green 60 / Blue 45 / White 0; X-A3; Micro-Nikkor 55mm f/2.8; f/8 1/60s ISO 200; two, lines');
  assert.equal((await ctx.call('POST', '/api/recipes', { name: ' ' })).status, 400);
  assert.equal((await ctx.call('POST', '/api/recipes', { name: 'x', red: 'lots' })).status, 400);

  const roll = await newRoll();
  await fujiScan(path.join(ctx.photos, 'recipe', 'A1.jpg'));
  await ok('POST', `/api/rolls/${roll.id}/scans/commit`, { folder: 'recipe', mark_scanned: true, scan_recipe_id: r.id });
  let d = await detail(roll.id);
  assert.deepEqual([d.scan_recipe_id, d.scan_setup, d.status], [r.id, r.text, 'scanned']);
  await ok('PATCH', `/api/recipes/${r.id}`, { red: 90 });
  await ok('PATCH', `/api/rolls/${roll.id}`, { scan_recipe_id: r.id, scan_setup: 'stale', notes: 'hi' });
  d = await detail(roll.id);
  assert.deepEqual([d.scan_setup, d.notes], [r.text, 'hi'], 'changing the recipe later leaves this roll alone');
  const [used] = await ok('GET', '/api/recipes');
  assert.deepEqual([used.rolls, used.film, !!used.last_used], [1, 'Ilford HP5 Plus', true]);
  await ok('POST', `/api/rolls/${roll.id}/exif/write`);
  assert.equal(readTags(path.join(ctx.photos, 'recipe', 'A1.jpg'))['XMP-film:ScanSetup'], r.text);

  await ok('PATCH', `/api/rolls/${roll.id}`, { scan_setup: 'by hand' });
  assert.equal((await detail(roll.id)).scan_recipe_id, null);
  await ok('PATCH', `/api/rolls/${roll.id}`, { scan_recipe_id: r.id });
  assert.equal((await ctx.call('DELETE', `/api/recipes/${r.id}`)).status, 204);
  d = await detail(roll.id);
  assert.deepEqual([d.scan_recipe_id, /Red 90/.test(d.scan_setup)], [null, true], 'the text survives the recipe');
});

test('double exposures, focus distance and exposure mode reach the scan', async () => {
  const roll = await newRoll();
  await ok('POST', `/api/rolls/${roll.id}/load`, { camera_id: cam.id });
  assert.equal((await ctx.call('POST', `/api/rolls/${roll.id}/exposures`, { number: 1 })).status, 404, 'the frame comes first');
  const f = await ok('POST', `/api/rolls/${roll.id}/frames`, { number: 1, lens_id: lens.id, aperture: 2, shutter: '1/60', focus: '5 ft', exposure_mode: 'manual' });
  assert.deepEqual([f.focus, f.exposure_mode], ['1.52', 'manual']);
  for (const bad of [{ focus: 'near' }, { exposure_mode: 'magic' }]) assert.equal((await ctx.call('PATCH', `/api/frames/${f.id}`, bad)).status, 400);
  await ok('POST', `/api/rolls/${roll.id}/exposures`, { number: 1, client_id: 'e1', aperture: 8 });
  await ok('POST', `/api/rolls/${roll.id}/exposures`, { number: 1, client_id: 'e1', shutter: '1/250', focus: '∞', notes: 'the moon' });
  const e = (await detail(roll.id)).frames[0].exposures;
  assert.deepEqual(e.map((x) => [x.aperture, x.shutter, x.focus, x.notes]), [[8, '1/250', 'inf', 'the moon']]);
  const other = await newRoll();
  assert.equal((await ctx.call('POST', `/api/rolls/${other.id}/exposures`, { number: 1, client_id: 'e1' })).status, 404);

  await ok('POST', `/api/rolls/${roll.id}/frames`, { number: 2, focus: 'inf' });
  for (const n of [1, 2]) await fujiScan(path.join(ctx.photos, 'double', `D${n}.jpg`));
  await ok('POST', `/api/rolls/${roll.id}/scans/commit`, { folder: 'double' });
  assert.equal((await ok('POST', `/api/rolls/${roll.id}/exif/write`)).failed, 0);
  const [a, b] = [1, 2].map((n) => readTags(path.join(ctx.photos, 'double', `D${n}.jpg`)));
  assert.deepEqual([a['ExifIFD:ExposureProgram'], a['ExifIFD:SubjectDistance'], a['ExifIFD:FNumber']], ['Manual', '1.52 m', 2]);
  assert.equal(a['XMP-film:Exposures'], '1: f/2, 1/60, Summicron 50, focus 1.52 m, manual | 2: f/8, 1/250, focus ∞, the moon');
  assert.deepEqual([b['ExifIFD:ExposureProgram'], b['XMP-film:Exposures']], [undefined, undefined], 'the scanning camera\'s mode is cleared');
  assert.match(b['ExifIFD:SubjectDistance'], /inf|undef/i);

  assert.equal((await ctx.call('DELETE', '/api/exposures/e1')).status, 204);
  assert.equal((await detail(roll.id)).frames[0].exposures, undefined);
});

test('focus distances and aperture lists are tidied', async () => {
  assert.deepEqual(['1,5', '80cm', '.45 m', '12', '', null].map(parseFocus), ['1.5', '0.8', '0.45', '12', null, null]);
  assert.deepEqual(['f/2 / 2.9 / 4.5', '6.3, 2, 9 ,2', '2,2.9', ''].map(parseApertures), ['2,2.9,4.5', '2,6.3,9', '2,2.9', null]);
  assert.equal((await ok('PATCH', `/api/lenses/${lens.id}`, { apertures: '9 6.3 2' })).apertures, '2,6.3,9');
  assert.equal((await ctx.call('PATCH', `/api/lenses/${lens.id}`, { apertures: 'wide' })).status, 400);
});

test('film formats of your own work like the built-in ones', async () => {
  assert.equal((await ctx.call('POST', '/api/cameras', { name: 'Minox B', format: 'Minox' })).status, 400);
  const f = await ok('POST', '/api/formats', { name: 'Minox', width_mm: 11, height_mm: 8, exposures: 50 });
  for (const name of ['minox', '35mm', 'Half Frame', '']) assert.ok((await ctx.call('POST', '/api/formats', { name })).status >= 400, name);
  const minox = await ok('POST', '/api/cameras', { name: 'Minox B', format: 'Minox' });
  const roll = await newRoll({ format: 'Minox', exposures: 50 });
  assert.equal((await ctx.call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: 'Disc' })).status, 400);
  assert.deepEqual((await ok('GET', `/api/cameras/${minox.id}/loadable`)).map((r) => r.id), [roll.id]);
  await ok('PATCH', `/api/formats/${f.id}`, { name: 'Minox 8×11' });
  assert.deepEqual([(await detail(roll.id)).format, (await ok('GET', `/api/cameras/${minox.id}`)).format], ['Minox 8×11', 'Minox 8×11']);
  assert.equal((await ctx.call('DELETE', `/api/formats/${f.id}`)).status, 409);
  await ok('DELETE', `/api/rolls/${roll.id}`); await ok('DELETE', `/api/cameras/${minox.id}`);
  assert.equal((await ctx.call('DELETE', `/api/formats/${f.id}`)).status, 204);
});

test('deleting several shots, and undoing it', async () => {
  const r = await newRoll();
  for (const n of [1, 2, 3]) await ok('POST', `/api/rolls/${r.id}/frames`, { number: n, aperture: 4, client_id: `gone-${n}` });
  await ok('POST', `/api/rolls/${r.id}/exposures`, { number: 2, aperture: 8, client_id: 'gone-second' });
  const before = (await detail(r.id)).frames;
  const db = ctx.app.db;
  const scan = db.prepare("INSERT INTO scan_file (roll_id, frame_id, path) VALUES (?, ?, 'undo/1.jpg')").run(r.id, before[0].id).lastInsertRowid;
  const frameOf = () => db.prepare('SELECT frame_id FROM scan_file WHERE id = ?').pluck().get(scan);

  const ids = [before[0].id, before[1].id];
  const out = await ok('POST', '/api/frames/delete', { frame_ids: ids });
  assert.deepEqual([out.deleted, out.scans], [2, 1]);
  assert.deepEqual((await detail(r.id)).frames.map((f) => f.number), [3]);
  assert.equal(frameOf(), null, 'the scan itself stays');
  assert.equal((await ctx.call('POST', '/api/frames/delete', { frame_ids: ids })).status, 404);

  await ok('POST', '/api/frames/undelete', { undo: out.undo });
  assert.deepEqual((await detail(r.id)).frames, before, 'back as they were, with the second exposure');
  assert.equal(frameOf(), before[0].id);
  assert.equal((await ctx.call('POST', '/api/frames/undelete', { undo: out.undo })).status, 409, 'only once');

  const again = await ok('POST', '/api/frames/delete', { frame_ids: ids });
  await ok('POST', `/api/rolls/${r.id}/frames`, { number: 2 });
  assert.equal((await ctx.call('POST', '/api/frames/undelete', { undo: again.undo })).status, 409);
  assert.deepEqual((await detail(r.id)).frames.map((f) => f.number), [2, 3], 'nothing is half restored');
});

test('deleting only the details keeps the frame, its scan and its rating', async () => {
  const r = await newRoll();
  await ok('POST', `/api/rolls/${r.id}/frames`, { number: 1, aperture: 4, lens_id: lens.id, notes: 'x', lat: 1, lng: 2, rating: 3, client_id: 'keep-1' });
  await ok('POST', `/api/rolls/${r.id}/exposures`, { number: 1, aperture: 8, client_id: 'keep-second' });
  const db = ctx.app.db;
  const [before] = (await detail(r.id)).frames;
  db.prepare("UPDATE frame SET photo = 'p.jpg' WHERE id = ?").run(before.id);
  before.photo = 'p.jpg';
  const scan = db.prepare("INSERT INTO scan_file (roll_id, frame_id, path) VALUES (?, ?, 'keep/1.jpg')").run(r.id, before.id).lastInsertRowid;

  const { undo } = await ok('POST', '/api/frames/delete', { frame_ids: [before.id], details_only: true });
  const [f] = (await detail(r.id)).frames;
  assert.deepEqual([f.id, f.number, f.client_id, f.rating], [before.id, 1, 'keep-1', 3]);
  assert.deepEqual([f.aperture, f.lens_id, f.notes, f.lat, f.lng, f.photo, f.exposures], [null, null, null, null, null, null, undefined]);
  assert.equal(db.prepare('SELECT frame_id FROM scan_file WHERE id = ?').pluck().get(scan), before.id);

  await ok('POST', '/api/frames/undelete', { undo });
  assert.deepEqual((await detail(r.id)).frames, [before]);
});

test('dates can be corrected on the roll and in its history', async () => {
  const mine = await ok('POST', '/api/cameras', { name: 'Olympus OM-1', format: '35mm' });
  const roll = await newRoll({ purchased_on: '2026-11-01' });
  await ok('POST', `/api/rolls/${roll.id}/load`, { camera_id: mine.id, date: '2026-11-20T10:15' });
  assert.equal((await detail(roll.id)).loaded_on, '2026-11-20T10:15');
  await ok('PATCH', `/api/rolls/${roll.id}`, { loaded_on: '2026-11-18', purchased_on: null });
  let d = await detail(roll.id);
  assert.deepEqual([d.loaded_on, d.purchased_on, d.status, d.camera_id], ['2026-11-18', null, 'loaded', mine.id], 'only the dates change');

  const [bought, loaded] = d.events;
  await ok('PATCH', `/api/rolls/${roll.id}/events/${loaded.id}`, { at: '2026-11-18T09:30' });
  d = await detail(roll.id);
  assert.deepEqual([d.events.find((e) => e.id === loaded.id).at, d.events.find((e) => e.id === bought.id).at], ['2026-11-18 09:30', bought.at]);
  for (const at of ['', 'yesterday', '2026-13-40']) assert.equal((await ctx.call('PATCH', `/api/rolls/${roll.id}/events/${loaded.id}`, { at })).status, 400, at);
  const other = await newRoll();
  assert.equal((await ctx.call('PATCH', `/api/rolls/${other.id}/events/${loaded.id}`, { at: '2026-11-18' })).status, 404, "another roll's history");
});
