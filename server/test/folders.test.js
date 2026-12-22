import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, fujiScan } from './helpers.js';
import { matchCity } from '../src/places.js';

let ctx, stock, roll;
const get = async (u) => (await ctx.call('GET', u)).body;
const rename = (p, name) => ctx.call('POST', '/api/library/rename-folder', { path: p, name });
const at = (...p) => path.join(ctx.photos, ...p);
const newRoll = async (folder, extra) => {
  await fujiScan(at(folder, 'A1.jpg'));
  const r = await ctx.call('POST', '/api/library/import', { in_place: folder, new_roll: { stock_id: stock.id, format: '35mm' }, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.roll;
};

before(async () => {
  ctx = await makeApp({ fileDb: true });
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  stock = (await get('/api/stocks'))[0];
  roll = await newRoll('2026/18 - Fotofast_%');
});
after(async () => { await ctx.app.close(); });

test('renaming a folder keeps its roll and scans linked', async () => {
  fs.mkdirSync(at('2026', '18 - Fotofast_% other'));
  await fujiScan(at('2026', '18 - Fotofast_% other', 'B.jpg'));
  ctx.db.prepare('INSERT INTO original_exif_archive VALUES (?, ?)').run('2026/18 - Fotofast_%/old.jpg', '{}');
  const r = await rename('2026/18 - Fotofast_%', ' Manila é ');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to, '2026/Manila é');
  assert.equal(r.body.library.rolls['2026/Manila é'].id, roll.id);
  assert.ok(fs.existsSync(at('2026', 'Manila é', 'A1.jpg')));
  const d = await get(`/api/rolls/${roll.id}`);
  assert.deepEqual([d.folder, d.scans.map((s) => s.path)], ['2026/Manila é', ['2026/Manila é/A1.jpg']]);
  assert.equal(ctx.db.prepare('SELECT path FROM original_exif_archive').pluck().get(), '2026/Manila é/old.jpg');
  const s = (await ctx.call('POST', '/api/library/sync')).body;
  assert.deepEqual([s.missing, s.missing_folders, s.added], [[], [], []]);
});

test('renaming a parent folder moves everything inside it, and back again', async () => {
  assert.equal((await rename('2026', 'Trips')).status, 200);
  assert.equal((await get(`/api/rolls/${roll.id}`)).scans[0].path, 'Trips/Manila é/A1.jpg');
  assert.equal((await rename('Trips', '2026')).status, 200);
  assert.equal((await get(`/api/rolls/${roll.id}`)).folder, '2026/Manila é');
  assert.equal((await rename('2026/Manila é', 'MANILA É')).status, 200, 'changing only capitals is fine');
  await rename('2026/MANILA É', 'Manila é');
});

test('bad names and clashes change nothing', async () => {
  for (const n of ['', '  ', 'a/b', 'a\\b', 'a:b', '..', '.x', '@x', 'x'.repeat(300), 5]) assert.equal((await rename('2026/Manila é', n)).status, 400, String(n));
  assert.equal((await rename('', 'x')).status, 400);
  assert.equal((await rename('../x', 'y')).status, 400);
  assert.equal((await rename('2026/gone', 'y')).status, 404);
  assert.equal((await rename('2026/Manila é', '18 - fotofast_% OTHER')).status, 409);
  ctx.db.prepare("INSERT INTO scan_file (roll_id, path, kind) VALUES (?, '2026/Ghost/x.jpg', 'final')").run(roll.id);
  assert.equal((await rename('2026/Manila é', 'Ghost')).status, 409);
  ctx.db.prepare("DELETE FROM scan_file WHERE path LIKE '%Ghost%'").run();
  assert.ok(fs.existsSync(at('2026', 'Manila é', 'A1.jpg')), 'the folder was put back');
  assert.equal((await get(`/api/rolls/${roll.id}`)).folder, '2026/Manila é');
});

test('a backup from before a rename still finds the scans', async () => {
  const b = (await ctx.call('POST', '/api/backups')).body;
  const name = b.name ?? b.backups[0].name;
  await rename('2026/Manila é', 'Manila 1');
  await rename('2026', 'Film');
  await ctx.call('POST', '/api/rolls/' + roll.id + '/rename');
  const file = (await get(`/api/rolls/${roll.id}`)).scans[0].path;
  const r = await ctx.call('POST', '/api/backups/restore', { name });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = await get(`/api/rolls/${roll.id}`);
  assert.deepEqual([d.folder, d.scans[0].path], ['Film/Manila 1', file]);
  assert.ok(fs.existsSync(at(...file.split('/'))));
});

test('a typed place is matched only when it is clear', () => {
  const label = (t) => matchCity(t)?.label ?? null;
  assert.equal(label('Manilla, Philippines'), 'Manila, Philippines');
  assert.equal(label('Manilla'), 'Manila, Philippines');
  assert.match(label('Manilla, Australia'), /New South Wales/);
  assert.match(label('Fitzroy vic'), /^Fitzroy, Victoria/);
  assert.match(label('Byron Bay'), /^Byron Bay/);
  assert.match(label('Melbourne Australia'), /^Melbourne, Victoria/);
  for (const t of ['Richmond', 'Home', 'home', 'Street', "Mum's house", 'Paris hotel', 'the beach', 'Beach, home', '', ',']) assert.equal(label(t), null, t);
});

test('places typed without choosing a suggestion get a point, and it can be taken back', async () => {
  const typed = await newRoll('typed', { location: 'Manilla, Philippines' });
  assert.equal((await get(`/api/rolls/${typed.id}`)).lat, 14.6042);
  await ctx.call('PATCH', `/api/rolls/${typed.id}`, { location: 'Kyoto', lat: null, lng: null });
  assert.equal(Math.round((await get(`/api/rolls/${typed.id}`)).lat), 35);

  // Saved by an earlier version, without points.
  const f = (await get(`/api/rolls/${roll.id}`)).frames[0];
  ctx.db.prepare("UPDATE film_roll SET location = 'Manilla', lat = NULL, lng = NULL WHERE id = ?").run(typed.id);
  ctx.db.prepare("UPDATE frame SET location = 'Manilla', lat = NULL, lng = NULL WHERE id = ?").run(f.id);
  ctx.db.prepare("UPDATE film_roll SET location = 'Richmond' WHERE id = ?").run(roll.id);
  const { placed } = (await ctx.call('POST', '/api/places/fill', {})).body;
  assert.deepEqual(placed, [{ place: 'Manilla', roll_ids: [typed.id], frame_ids: [f.id], label: 'Manila, Philippines', lat: 14.6042, lng: 120.9822 }]);
  assert.equal((await get('/api/map')).frames.length, 2);
  await ctx.call('POST', '/api/places/unfill', placed[0]);
  assert.equal((await get('/api/map')).places[0].frame_ids.length, 2);
  assert.deepEqual((await ctx.call('POST', '/api/places/fill', {})).body.placed, [], 'not guessed again');
});
