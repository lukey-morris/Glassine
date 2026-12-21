import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp, fujiScan } from './helpers.js';
import { Database } from '../src/sqlite.js';
import { openDb } from '../src/db.js';
import { migrations } from '../src/migrations.js';

let ctx, stock, roll;
before(async () => {
  ctx = await makeApp({ fileDb: true });
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  stock = (await ctx.call('GET', '/api/stocks')).body[0];
  for (const n of [1, 2]) await fujiScan(path.join(ctx.photos, 'a', `DSCF${n}.jpg`));
  roll = (await ctx.call('POST', '/api/library/import', { in_place: 'a', new_roll: { stock_id: stock.id, format: '35mm' } })).body.roll;
});
after(async () => { await ctx.app.close(); });
const list = async () => (await ctx.call('GET', '/api/backups')).body.backups;

test('a daily backup is made on start, once per day', async () => {
  ctx.app.backups.daily();
  assert.deepEqual((await list()).map((b) => b.kind), ['daily']);
});

test('restore brings back the library, but keeps original EXIF and new file names', async () => {
  const b = (await ctx.call('POST', '/api/backups')).body.backups.find((x) => x.kind === 'manual');
  // After the backup: tag the files, rename them and delete nothing on disk.
  assert.equal((await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`)).body.ok, 2);
  assert.equal((await ctx.call('POST', `/api/rolls/${roll.id}/rename`)).body.renamed, 2);
  await ctx.call('PATCH', `/api/rolls/${roll.id}`, { notes: 'after the backup' });
  await fujiScan(path.join(ctx.photos, 'b', 'X1.jpg'));
  const later = (await ctx.call('POST', '/api/library/import', { in_place: 'b', new_roll: { stock_id: stock.id, format: '35mm' } })).body.roll;
  await ctx.call('POST', `/api/rolls/${later.id}/exif/write`);

  const r = await ctx.call('POST', '/api/backups/restore', { name: b.name });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok((await list()).some((x) => x.name === r.body.safety), 'the replaced library was backed up');
  assert.equal((await ctx.call('GET', '/api/rolls')).body.length, 1, 'the later roll is gone');
  const d = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  assert.equal(d.notes, null);
  assert.ok(d.scans.every((s) => fs.existsSync(path.join(ctx.photos, s.path))), 'scans still point at the renamed files');
  assert.equal((await ctx.call('GET', `/api/scans/${d.scans[0].id}/original-exif`)).body['EXIF:Make'], 'FUJIFILM');
  assert.equal((await ctx.call('GET', '/api/settings')).body.photos_dir, ctx.photos);

  // A file tagged under a roll the backup doesn't have still gets its real original back.
  const again = (await ctx.call('POST', '/api/library/import', { in_place: 'b', new_roll: { stock_id: stock.id, format: '35mm' } })).body.roll;
  await ctx.call('POST', `/api/rolls/${again.id}/exif/write`);
  const s = (await ctx.call('GET', `/api/rolls/${again.id}`)).body.scans[0];
  assert.equal((await ctx.call('GET', `/api/scans/${s.id}/original-exif`)).body['EXIF:Model'], 'X-A3');
});

test('a damaged backup is refused and nothing changes', async () => {
  const name = 'glassine-20200101-000000-manual.db';
  fs.writeFileSync(path.join(ctx.app.backups.defaultDir, name), 'not a database');
  const n = (await ctx.call('GET', '/api/rolls')).body.length;
  assert.equal((await ctx.call('POST', '/api/backups/restore', { name })).status, 400);
  assert.equal((await ctx.call('POST', '/api/backups/restore', { name: '../glassine.db' })).status, 400);
  assert.equal((await ctx.call('GET', '/api/rolls')).body.length, n);
});

test('a missing backup folder falls back to the app folder and says so', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-bk-'));
  const s = (await ctx.call('PUT', '/api/backups/folder', { dir })).body;
  assert.ok(s.backups.some((b) => b.dir === dir && b.kind === 'daily'), 'the new folder gets a copy straight away');
  fs.rmSync(dir, { recursive: true });
  const m = (await ctx.call('POST', '/api/backups')).body;
  assert.match(m.error, /Couldn't write to/);
  assert.ok(!fs.existsSync(dir), 'the missing folder is not recreated');
  assert.equal((await ctx.call('PUT', '/api/backups/folder', { dir: null })).body.custom, false);
});

test('old daily backups are pruned; manual ones are kept', async () => {
  const dir = ctx.app.backups.defaultDir;
  for (let i = 10; i < 45; i++) fs.writeFileSync(path.join(dir, `glassine-201901${String(i % 28 + 1).padStart(2, '0')}-0000${i}-daily.db`), '');
  ctx.app.backups.prune(dir);
  assert.equal((await list()).filter((b) => b.kind === 'daily').length, 30);
  assert.ok((await list()).filter((b) => b.kind === 'manual').length >= 2);
});

test('upgrading a v0.1.0 database backs it up first and keeps every row', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-up-'));
  const file = path.join(dir, 'glassine.db');
  const old = new Database(file);
  old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at DATETIME)');
  for (const m of migrations.slice(0, 3)) { old.exec(m.sql); old.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(m.version); }
  old.exec(`INSERT INTO film_stock (manufacturer,name,box_iso,type,process) VALUES ('Ilford','HP5 Plus',400,'bw','BW');
    INSERT INTO camera (name, format) VALUES ('FM2','35mm');
    INSERT INTO film_roll (code, stock_id, format, status, camera_id) VALUES ('2026-001',1,'35mm','scanned',1);
    INSERT INTO frame (roll_id, number, aperture) VALUES (1,1,8);
    INSERT INTO scan_file (roll_id, frame_id, path, original_exif) VALUES (1,1,'a/1.jpg','{}');`);
  old.close();
  const db = openDb(file);
  assert.deepEqual({ ...db.prepare('SELECT frame_id, original_exif FROM scan_file').get() }, { frame_id: 1, original_exif: '{}' });
  assert.equal(db.prepare('SELECT log_mode FROM film_roll').pluck().get(), 'frames');
  db.close();
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.endsWith('-before-update.db')).length, 1);
  openDb(file).close();
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 1, 'no second copy when nothing changes');
});
