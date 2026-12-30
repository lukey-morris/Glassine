// Computers that keep one log between them, through a folder like iCloud's and through a website.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { makeApp } from './helpers.js';
import { SharedLog } from '../src/sync/log.js';
import { savePhoto, photoFile } from '../src/sync/photos.js';

const skip = !process.env.CI && spawnSync('php', ['-v']).error ? 'PHP isn\'t installed' : false;
const all = [];
let web, url, dir;
async function device(name, icloud) {
  const c = await makeApp({ fileDb: true });
  const { group } = c.app;
  Object.defineProperty(group, 'name', { value: name });
  if (icloud) { group.folder = path.join(icloud, 'iCloud', 'Glassine', 'Documents'); fs.mkdirSync(path.dirname(path.dirname(group.folder)), { recursive: true }); }
  const ok = async (...a) => { const r = await c.call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
  const sync = async () => { c.app.phone.relay.asked = []; await group.round(true); assert.equal(group.error, null); };
  const d = { ...c, group, ok, sync, look: () => ok('GET', '/api/rolls').then((r) => (r.rolls ?? r).map((x) => `${x.stock_name ?? x.film ?? ''} ${x.format} ${x.status} ${x.camera_name ?? '-'} ${x.frame_count ?? ''}`).sort()) };
  d.fill = async (film) => {
    const stock = (await ok('GET', '/api/stocks')).find((s) => s.name === film);
    d.cam = await ok('POST', '/api/cameras', { name: 'Leica M4', format: '35mm' });
    [d.roll] = await ok('POST', '/api/rolls/purchase', { stock_id: stock.id, format: '35mm', exposures: 36, qty: 1 });
    await ok('POST', `/api/rolls/${d.roll.id}/load`, { camera_id: d.cam.id, shot_iso: 400 });
    d.frame = await ok('POST', `/api/rolls/${d.roll.id}/frames`, { aperture: 8 });
  };
  d.photo = async () => {
    const cid = c.db.prepare('SELECT client_id FROM frame WHERE id = ?').pluck().get(d.frame.id) ?? null;
    if (!cid) { group.notice(); }
    const id = c.db.prepare('SELECT client_id FROM frame WHERE id = ?').pluck().get(d.frame.id);
    await savePhoto(c.db, c.config, id, await sharp({ create: { width: 40, height: 30, channels: 3, background: '#335577' } }).jpeg().toBuffer());
  };
  d.held = () => c.db.prepare('SELECT photo FROM frame WHERE photo IS NOT NULL').pluck().all().filter((p) => fs.existsSync(photoFile(c.config, p))).length;
  all.push(d);
  return d;
}
/** Until nobody has anything new. */
const settle = async (...ds) => { for (let i = 0; i < 4; i++) for (const d of ds) await d.sync(); };
const same = (...ds) => { const [a, ...rest] = ds.map((d) => d.group.shared.log.json(0).items); for (const b of rest) assert.deepEqual(b, a); };

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-web-'));
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  web = spawn('php', ['-d', 'post_max_size=20M', '-S', `127.0.0.1:${port}`, '-t', dir], { stdio: 'ignore' });
  url = `http://127.0.0.1:${port}/glassine-relay.php`;
  for (let i = 0; i < 100 && !(await fetch(url).catch(() => null)); i++) await new Promise((r) => { setTimeout(r, 50); });
});
after(async () => { web?.kill(); for (const d of all) await d.app.close(); });

test('two computers and one iCloud folder', async () => {
  const cloud = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-icloud-'));
  const a = await device('Studio', cloud), b = await device('Laptop', cloud), none = await device('Linux');
  assert.equal((await none.call('POST', '/api/group/on', { icloud: true })).status, 400);
  assert.match((await a.call('POST', '/api/group/on', { icloud: true })).body.error, /iPhone or iPad first/);
  fs.mkdirSync(path.dirname(a.group.folder));
  await a.fill('HP5 Plus');
  await b.fill('Portra 400');
  await a.photo();
  let s = await a.ok('POST', '/api/group/on', { icloud: true });
  assert.deepEqual([s.on, s.icloud, s.web, s.devices.map((d) => d.name)], [true, true, null, ['Studio']]);
  const seen = await b.ok('POST', '/api/group/look', { icloud: true });
  assert.deepEqual(seen, { devices: ['Studio'], there: { rolls: 1, shots: 1 }, here: { rolls: 1, shots: 1 } });
  assert.equal(b.group.on, false);
  await b.ok('POST', '/api/group/on', { icloud: true });
  assert.ok((await b.ok('GET', '/api/backups')).backups.some((x) => x.kind === 'manual'), 'a backup from just before');
  await settle(a, b);
  same(a, b);
  assert.equal((await a.ok('GET', '/api/cameras')).length, 1, 'the same camera');
  assert.deepEqual([a.held(), b.held()], [1, 1], 'the photo came along');
  s = await b.ok('GET', '/api/group');
  assert.deepEqual(s.devices.map((d) => [d.name, d.me]), [['Laptop', true], ['Studio', false]]);

  // Nothing is written while nothing changes.
  const files = () => fs.readdirSync(path.join(a.group.folder, 'Sync')).map((f) => fs.statSync(path.join(a.group.folder, 'Sync', f)).mtimeMs);
  const was = files();
  await settle(a, b);
  assert.deepEqual(files(), was);

  // A file that's half here waits, and one from a newer version stops with a reason.
  const odd = path.join(a.group.folder, 'Sync', `${'e'.repeat(32)}.glassine`);
  fs.writeFileSync(odd, 'half');
  await a.sync();
  fs.writeFileSync(odd, SharedLog.pack({ v: 2, device: 'e'.repeat(32), items: {} }));
  await a.group.round(true);
  assert.match(a.group.error, /newer Glassine/);
  fs.rmSync(odd);

  // Both log on one roll without seeing each other.
  const there = a.db.prepare("SELECT id FROM film_roll WHERE status = 'loaded'").pluck().get();
  const uid = a.db.prepare("SELECT uid FROM sync_uid WHERE type = 'roll' AND local = ?").pluck().get(there);
  const roll = { id: b.db.prepare('SELECT local FROM sync_uid WHERE uid = ?').pluck().get(uid) };
  await a.ok('POST', `/api/rolls/${there}/frames`, {});
  await b.ok('POST', `/api/rolls/${roll.id}/frames`, {});
  await settle(a, b);
  same(a, b);
  s = await a.ok('GET', '/api/group');
  assert.deepEqual(s.check.map((c) => [c.id, c.frames]), [[there, [2, 3]]]);
  s = await a.ok('POST', '/api/group/checked', { roll: there });
  assert.deepEqual(s.check, []);
  await settle(a, b);
  assert.deepEqual((await b.ok('GET', '/api/group')).check, []);

  // Restoring a backup turns Sync off here. Whether it's from before or after Sync was turned on, nothing ends up twice:
  // what was deleted since is back everywhere, and shots logged since come back here.
  const count = (d, t = 'film_roll') => d.db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();
  const old = b.group.shared.log.device;
  const names = (r) => r.backups.filter((x) => x.kind === 'manual').map((x) => x.name);
  const [before] = names(await b.ok('GET', '/api/backups')), later = names(await b.ok('POST', '/api/backups')).find((n) => n !== before);
  await b.ok('DELETE', `/api/rolls/${roll.id}`);
  await b.ok('POST', `/api/rolls/${b.roll.id}/frames`, {});
  await settle(b, a);
  assert.deepEqual([count(a), count(a, 'frame')], [1, 2]);
  await b.ok('POST', '/api/backups/restore', { name: later });
  assert.equal(b.group.on, false);
  assert.deepEqual([count(b), count(b, 'frame')], [2, 4]);
  await a.sync();
  assert.deepEqual((await a.ok('GET', '/api/group')).devices.map((d) => d.name), ['Studio']);
  await b.ok('POST', '/api/group/on', { icloud: true });
  await settle(a, b);
  same(a, b);
  assert.notEqual(b.group.shared.log.device, old);
  for (const d of [a, b]) assert.deepEqual([count(d), count(d, 'frame'), count(d, 'camera')], [2, 5, 1]);
  await b.ok('POST', '/api/backups/restore', { name: before });
  assert.deepEqual([count(b), count(b, 'frame')], [1, 1]);
  await b.ok('POST', '/api/group/on', { icloud: true });
  await settle(a, b);
  same(a, b);
  for (const d of [a, b]) assert.deepEqual([count(d), count(d, 'frame'), count(d, 'camera')], [2, 5, 1]);

  // Removed on one, it stops on the other, which keeps its log.
  await a.ok('DELETE', `/api/group/devices/${b.group.shared.log.device}`);
  await a.sync(); await b.sync().catch(() => {});
  assert.equal(b.group.on, false);
  assert.equal(count(b), 2);
});

test('three devices and a website, one of them in iCloud too', { skip }, async () => {
  const cloud = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-icloud-'));
  const a = await device('Studio'), b = await device('Laptop', cloud), c = await device('Attic'), d = await device('Mac', cloud);
  await a.fill('HP5 Plus');
  await a.photo();
  assert.equal((await a.call('POST', '/api/group/on', { web: true })).status, 409, 'no website yet');
  fs.writeFileSync(path.join(dir, 'glassine-relay.php'), (await a.app.inject('/api/phone/relay/file')).body);
  assert.equal((await a.ok('PUT', '/api/group/website', { url })).website, url);
  let s = await a.ok('POST', '/api/group/on', { web: true });
  assert.deepEqual([s.on, s.web], [true, url]);

  const { url: link } = await a.ok('POST', '/api/group/invite');
  assert.equal((await b.call('POST', '/api/group/on', { link: link.replace(/s=\w{4}/, 's=0000') })).status, 409, 'another secret opens nothing');
  assert.equal((await b.call('POST', '/api/group/look', { link: 'glassine://pair?v=1' })).status, 400);
  assert.equal(b.group.on, false);
  assert.deepEqual((await b.ok('POST', '/api/group/look', { link })).there, { rolls: 1, shots: 1 });
  await b.fill('Portra 400');
  await b.ok('POST', '/api/group/on', { link });
  assert.equal(b.db.prepare('SELECT COUNT(*) FROM film_roll').pluck().get(), 2, 'straight away');
  await settle(a, b);
  same(a, b);
  assert.deepEqual([a.held(), b.held()], [1, 1]);
  assert.equal(a.group.invites.length, 0);
  assert.equal(a.group.left.size, 0, 'the photo is off the website once it has arrived');

  // The third joins from the second, and the first is off meanwhile.
  await c.ok('POST', '/api/group/on', { link: (await b.ok('POST', '/api/group/invite')).url });
  fs.mkdirSync(path.dirname(b.group.folder));
  await b.ok('POST', '/api/group/on', { icloud: true });
  await d.fill('Tri-X 400');
  await d.ok('POST', '/api/group/on', { icloud: true });
  await settle(b, c, d);
  await settle(a, b, c, d);
  same(a, b, c, d);
  assert.deepEqual([a, b, c, d].map((x) => x.held()), [1, 1, 1, 1]);
  assert.equal(c.db.prepare('SELECT COUNT(*) FROM film_roll').pluck().get(), 3, 'from iCloud, through the one that has both');
  assert.deepEqual(a.group.peers().length, 2, 'nobody asks the website for the one that isn\'t there');

  // The website sees nothing readable.
  const box = fs.readdirSync(dir).find((f) => f.startsWith('.glassine-'));
  for (const x of fs.readdirSync(path.join(dir, box))) if (x !== '.htaccess') for (const f of fs.readdirSync(path.join(dir, box, x))) assert.ok(!fs.readFileSync(path.join(dir, box, x, f)).includes('Leica'));

  s = await c.ok('POST', '/api/group/off');
  assert.equal(s.on, false);
  await settle(a, b);
  assert.equal(a.group.peers().length, 1);
  assert.equal(c.db.prepare('SELECT COUNT(*) FROM film_roll').pluck().get(), 3);
});

test('asks the website sparingly', { skip }, async () => {
  const a = all.find((d) => d.group.web), { group } = a, now = Date.now();
  Object.assign(group, { last: now, quiet: 0, dirty: false });
  a.app.phone.relay.asked = [];
  assert.equal(group.due(now + 30000), false);
  group.dirty = true;
  assert.equal(group.due(now + 30000), true, 'a change here goes sooner');
  group.dirty = false;
  assert.equal(group.due(now + 61000), true);
  group.quiet = 5;
  assert.equal(group.due(now + 200000), false);
  assert.equal(group.due(now + 301000), true);
  a.app.phone.relay.asked = Array(7).fill(now);
  group.dirty = true;
  assert.equal(group.due(now + 30000), false);
});
