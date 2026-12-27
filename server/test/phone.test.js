import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import sharp from 'sharp';
import { makeApp } from './helpers.js';

let ctx, token, link, hp5, cam, lens;

/** A request like the phone's: it trusts only the certificate from the QR code. */
function phone(method, url, body, { auth = token, type = 'application/json' } = {}) {
  const data = body === undefined ? null : Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: link.get('p'), method, path: url, rejectUnauthorized: false, agent: false,
      headers: { ...(data && { 'content-type': type, 'content-length': Buffer.byteLength(data) }), ...(auth && { authorization: `Bearer ${auth}` }) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c)).on('end', () => {
        const text = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
      });
    });
    req.on('socket', (s) => s.on('secureConnect', () => {
      const fp = crypto.createHash('sha256').update(s.getPeerCertificate().raw).digest('hex');
      if (fp !== link.get('f')) req.destroy(new Error('wrong certificate'));
    }));
    req.on('error', reject);
    req.end(data);
  });
}
const push = async (...ops) => (await phone('POST', '/sync/push', { ops })).body.results;
const state = async () => (await phone('GET', '/sync/state')).body;
const pair = async () => { link = new URL((await ctx.call('POST', '/api/phone/pair')).body.url).searchParams; };

before(async () => {
  ctx = await makeApp({ fileDb: true });
  Object.assign(ctx.config, { syncPort: 0, syncHost: '127.0.0.1' });
  hp5 = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name === 'HP5 Plus');
  lens = (await ctx.call('POST', '/api/lenses', { name: '50mm f/2', max_aperture: 2 })).body;
  cam = (await ctx.call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm', default_lens_id: lens.id })).body;
  await ctx.call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 2 });
});
after(async () => { await ctx.app.close(); });

test('nothing listens until sync is turned on', async () => {
  assert.equal((await ctx.call('GET', '/api/phone')).body.running, false);
  assert.equal((await ctx.call('POST', '/api/phone/pair')).status, 409);
  const s = (await ctx.call('PUT', '/api/phone', { enabled: true })).body;
  assert.deepEqual([s.enabled, s.running, s.error], [true, true, null]);
});

test('pairing needs a fresh code, which works once', async () => {
  await pair();
  assert.equal((await phone('POST', '/sync/pair', { code: 'wrong', name: 'x' }, { auth: null })).status, 403);
  const ok = await phone('POST', '/sync/pair', { code: link.get('c'), name: 'Test phone' }, { auth: null });
  assert.equal(ok.status, 200);
  assert.equal((await phone('POST', '/sync/pair', { code: link.get('c'), name: 'x' }, { auth: null })).status, 403, 'used');
  await pair();
  ctx.app.phone.code.expires = Date.now() - 1;
  assert.equal((await phone('POST', '/sync/pair', { code: link.get('c'), name: 'x' }, { auth: null })).status, 403, 'expired');
  token = ok.body.token;
  assert.equal((await phone('GET', '/sync/state', undefined, { auth: null })).status, 401);
  assert.equal((await phone('GET', '/sync/state', undefined, { auth: 'nope' })).status, 401);
  assert.equal((await phone('PUT', '/sync/photos/x', Buffer.from('x'), { auth: null, type: 'image/jpeg' })).status, 401);
  assert.equal((await phone('GET', '/api/rolls')).status, 404, 'the rest of the API is not reachable');
  assert.ok(!JSON.stringify((await ctx.call('GET', '/api/phone')).body).includes(token));
});

test('a roll loaded, shot and finished offline arrives once, even when sent twice', async () => {
  const roll = (await state()).in_stock[0];
  const ref = { roll_id: roll.id, stock_id: roll.stock_id };
  const ops = [
    { id: 'a', type: 'load', ...ref, camera_id: cam.id, shot_iso: 800, date: '2026-12-20T09:00:00' },
    ...[1, 2, 3].map((n) => ({ id: `f${n}`, type: 'frame', ...ref, client_id: `c${n}`, number: n, lens_id: lens.id, aperture: 4, shutter: '1/125', taken_at: `2026-12-20T10:0${n}:00`, lat: -37.8, lng: 144.9, assumed: 'aperture,shutter' })),
    { id: 'd', type: 'delete_frame', ...ref, client_id: 'c3' },
  ];
  assert.ok((await push(...ops)).every((r) => r.ok));
  assert.ok((await push(...ops)).every((r) => r.ok), 'a repeat is fine');
  const loaded = (await state()).loaded[0];
  assert.deepEqual([loaded.id, loaded.shot_iso, loaded.camera_id, loaded.frames.length], [roll.id, 800, cam.id, 2]);
  assert.match(loaded.code, /^2026-\d{3}$/);
  assert.equal(loaded.frames[0].assumed, 'aperture,shutter');

  assert.ok((await push({ id: 'z', type: 'finish', ...ref, roll_code: loaded.code, date: '2026-12-21T18:00:00' }))[0].ok);
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.status, 'exposed');
  assert.ok((await push({ id: 'z', type: 'finish', ...ref }, { id: 'l', type: 'frame', ...ref, client_id: 'c1', number: 1, notes: 'late note' })).every((r) => r.ok));
  const f = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body.frames[0];
  assert.deepEqual([f.notes, f.aperture], ['late note', 4], 'only the changed fields are touched');
});

test('one refused change does not stop the others, and a different roll is never written to', async () => {
  const roll = (await state()).in_stock[0];
  const r = await push(
    { id: 1, type: 'frame', roll_id: 9999, stock_id: hp5.id, client_id: 'q', number: 1 },
    { id: 2, type: 'frame', roll_id: roll.id, stock_id: hp5.id + 1, client_id: 'q', number: 1 },
    { id: 3, type: 'frame', roll_id: roll.id, stock_id: hp5.id, roll_code: '1999-001', client_id: 'q', number: 1 },
    { id: 4, type: 'nonsense' }, null,
    { id: 5, type: 'load', roll_id: roll.id, stock_id: hp5.id, camera_id: cam.id, shot_iso: 400 },
  );
  assert.deepEqual(r.map((x) => x.ok), [false, false, false, false, false, true]);
  assert.ok(r.slice(0, 4).every((x) => x.error));
});

test('a frame logged on both keeps what the computer had', async () => {
  const roll = (await state()).loaded[0];
  await ctx.call('POST', `/api/rolls/${roll.id}/frames`, { number: 1, aperture: 8, notes: 'from the Mac', client_id: 'mac1' });
  const [r] = await push({ id: 1, type: 'frame', roll_id: roll.id, stock_id: hp5.id, client_id: 'phone1', number: 1, aperture: null, notes: null, lat: 1, lng: 2, assumed: 'aperture' });
  assert.deepEqual([r.ok, r.client_id], [true, 'mac1']);
  const [f] = (await state()).loaded[0].frames;
  assert.deepEqual([f.aperture, f.notes, f.lat, f.assumed], [8, 'from the Mac', 1, null]);
  // The phone shows a place chosen on the computer as an area, not an exact point.
  const placed = (await ctx.call('POST', `/api/rolls/${roll.id}/frames`, { number: 9, location: 'Fitzroy', lat: -37.8, lng: 144.98, place_point: 1 })).body;
  const got = (await state()).loaded[0].frames.find((x) => x.number === 9);
  assert.deepEqual([got.location, got.lat, got.place_point], ['Fitzroy', -37.8, 1]);
  await ctx.call('DELETE', `/api/frames/${placed.id}`);

  // Deleting one the computer logged without a client id, as the phone names it.
  const extra = (await ctx.call('POST', `/api/rolls/${roll.id}/frames`, { number: 2 })).body;
  const del = { id: 2, type: 'delete_frame', roll_id: roll.id, stock_id: hp5.id, client_id: `mac-${extra.id}`, frame_id: extra.id };
  assert.ok((await push(del, del)).every((x) => x.ok));
  assert.equal((await state()).loaded[0].frames.length, 1);
});

test('reference photos are reduced, stripped of metadata, replaced and removable', async () => {
  const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#357' } }).withExif({ IFD0: { Make: 'Apple' } }).jpeg().toBuffer();
  const put = (cid, b = big) => phone('PUT', `/sync/photos/${cid}`, b, { type: 'image/jpeg' });
  assert.equal((await put('missing')).status, 404);
  assert.equal((await put('mac1', Buffer.from('not a photo'))).status, 400);
  assert.equal((await put('mac1')).status, 204);
  assert.equal((await put('mac1')).status, 204);
  const dir = path.join(ctx.config.dataDir, 'reference-photos');
  assert.equal(fs.readdirSync(dir).length, 1, 'the earlier photo is gone');
  const meta = await sharp(path.join(dir, fs.readdirSync(dir)[0])).metadata();
  assert.deepEqual([meta.width, meta.height, meta.exif], [1600, 1067, undefined]);
  const [f] = (await state()).loaded[0].frames;
  assert.equal(f.has_photo, 1);
  assert.equal((await ctx.call('GET', `/api/frames/${f.id}/photo`)).status, 200);
  assert.equal((await ctx.call('DELETE', `/api/frames/${f.id}/photo`)).status, 204);
  assert.equal((await ctx.call('GET', `/api/frames/${f.id}/photo`)).status, 404);
});

test('film boxes scanned on the phone are added once', async () => {
  const n = (await state()).in_stock.length;
  const op = { id: 'buy-1', type: 'purchase', stock_id: hp5.id, format: '35mm', exposures: 36, qty: 5, barcode: '4006381333931', pack: 5 };
  assert.ok((await push(op, op))[1].ok);
  const s = await state();
  assert.equal(s.in_stock.length, n + 5);
  assert.deepEqual(s.barcodes, [{ code: '4006381333931', stock_id: hp5.id, format: '35mm', exposures: 36, pack: 5 }]);
});

test('stock is moved, corrected and removed from the phone', async () => {
  const buy = { id: 'buy-2', type: 'purchase', stock_id: hp5.id, format: '120', exposures: 12, qty: 3, storage: 'fridge', unit_price_cents: 1450 };
  await push(buy);
  const mine = async () => (await state()).in_stock.filter((r) => r.format === '120');
  const [a, b, c] = await mine();
  assert.equal(a.storage, 'fridge');
  assert.equal((await ctx.call('GET', `/api/rolls/${a.id}`)).body.price_cents, 1450);
  const ref = (r) => ({ roll_id: r.id, stock_id: r.stock_id });
  const ops = [
    { id: 's1', type: 'stock', ...ref(a), storage: 'freezer' },
    { id: 's2', type: 'stock', ...ref(b), expires_on: '2027-05-31' },
    { id: 's3', type: 'remove', ...ref(c) },
  ];
  assert.ok((await push(...ops)).every((r) => r.ok));
  // The removed roll's id goes to the next one bought. A repeated removal must leave that one alone.
  await ctx.call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '120', qty: 1 });
  assert.equal((await mine()).some((r) => r.id === c.id), true, 'the id was reused');
  assert.ok((await push(...ops)).every((r) => r.ok));
  const now = await mine();
  assert.equal(now.length, 3);
  assert.deepEqual([now.find((r) => r.id === a.id).storage, now.find((r) => r.id === b.id).storage], ['freezer', 'fridge']);
  assert.equal(now.find((r) => r.id === b.id).expires_on, '2027-05-31');
  const inCamera = (await state()).loaded[0];
  assert.equal((await push({ id: 's4', type: 'remove', ...ref(inCamera) }))[0].ok, false, 'only film in stock can be removed');
});

test('a finished roll is followed to the lab and back, never backwards', async () => {
  const roll = (await state()).developing[0];
  assert.equal(roll.status, 'exposed');
  const ref = { roll_id: roll.id, stock_id: roll.stock_id, roll_code: roll.code };
  const lab = { id: 'l1', type: 'status', ...ref, to: 'at_lab', date: '2026-12-22', lab: 'Hillvale' };
  const back = { id: 'l2', type: 'status', ...ref, to: 'developed', date: '2026-12-29', dev_cost_cents: 1800 };
  assert.ok((await push(lab, back, lab, back)).every((r) => r.ok));
  const s = await state();
  const r = s.developing.find((x) => x.id === roll.id);
  assert.deepEqual([r.status, r.lab, r.sent_on, r.returned_on], ['developed', 'Hillvale', '2026-12-22', '2026-12-29']);
  assert.deepEqual(s.labs, ['Hillvale']);
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.events.length, 5, 'bought, loaded, finished, sent and developed, each once');
  const loaded = s.loaded[0];
  assert.equal((await push({ id: 'l3', type: 'status', roll_id: loaded.id, stock_id: loaded.stock_id, to: 'at_lab' }))[0].ok, false);
});

test('a finished roll comes with its shots, and their locations can be changed or removed', async () => {
  const roll = (await state()).developing[0];
  const ref = { roll_id: roll.id, stock_id: roll.stock_id, roll_code: roll.code };
  const shot = async () => (await state()).developing.find((r) => r.id === roll.id).frames.find((f) => f.client_id === 'place1');
  const number = Math.max(0, ...roll.frames.map((f) => f.number)) + 1;
  await push({ id: 'loc1', type: 'frame', ...ref, client_id: 'place1', number, aperture: 4 });
  // Named on the computer, so its point is only the middle of the place.
  await ctx.call('PATCH', `/api/frames/${(await shot()).id}`, { location: 'Fitzroy', place: { lat: -37.8, lng: 144.98 } });
  assert.equal((await shot()).place_point, 1);
  assert.ok((await push({ id: 'loc2', type: 'frame', ...ref, client_id: 'place1', number, lat: -37.8059, lng: 144.9722 }))[0].ok);
  let f = await shot();
  assert.deepEqual([f.lat, f.lng, f.place_point, f.location, f.aperture], [-37.8059, 144.9722, null, 'Fitzroy', 4]);
  assert.ok((await push({ id: 'loc3', type: 'frame', ...ref, client_id: 'place1', number, lat: null, lng: null }))[0].ok);
  f = await shot();
  assert.deepEqual([f.lat, f.lng, f.location, f.aperture], [null, null, null, 4], 'its name goes too, or the map would place it again');
});

test('a roll goes from storage to a camera and back, even when everything is sent twice', async () => {
  const xa = (await ctx.call('POST', '/api/cameras', { name: 'XA', format: '35mm' })).body;
  const other = (await ctx.call('POST', '/api/cameras', { name: 'XA', format: '35mm', serial: 'B2' })).body;
  const roll = (await state()).in_stock.find((r) => r.format === '35mm');
  const ref = { roll_id: roll.id, stock_id: roll.stock_id };
  const unused = [
    { id: 'm1', type: 'load', ...ref, camera_id: xa.id, shot_iso: 400, date: '2026-12-22T09:00:00' },
    { id: 'm2', type: 'unload', ...ref, to: 'in_stock', storage: 'freezer' },
  ];
  assert.ok((await push(...unused)).every((r) => r.ok));
  assert.ok((await push(...unused)).every((r) => r.ok));
  let back = (await state()).in_stock.find((r) => r.id === roll.id);
  assert.deepEqual([back.storage, back.camera_id, back.shot_iso, back.loaded_on], ['freezer', null, null, null], 'a repeat does not load it again');

  const partShot = [
    { id: 'm3', type: 'load', ...ref, camera_id: xa.id, shot_iso: 800, date: '2026-12-22T10:00:00' },
    { id: 'm4', type: 'frame', ...ref, client_id: 'p1', number: 1, aperture: 8 },
    { id: 'm5', type: 'unload', ...ref, to: 'parked', storage: 'fridge' },
  ];
  assert.ok((await push(...partShot, ...partShot)).every((r) => r.ok));
  let s = await state();
  assert.equal(s.loaded.some((r) => r.id === roll.id), false);
  const parked = s.parked.find((r) => r.id === roll.id);
  assert.deepEqual([parked.storage, parked.frames.length, parked.shot_iso], ['fridge', 1, 800]);
  assert.equal((await push({ id: 'm6', type: 'unload', ...ref, to: 'in_stock' }))[0].ok, false, 'frames are never thrown away');

  const again = { id: 'm7', type: 'reload', ...ref, camera_id: other.id, date: '2026-12-23T10:00:00' };
  assert.ok((await push(again, again)).every((r) => r.ok));
  const { body: full } = await ctx.call('GET', `/api/rolls/${roll.id}`);
  assert.deepEqual(full.cameras.map((c) => [c.camera_id, c.start_frame]), [[xa.id, 1], [other.id, 2]]);
  assert.equal(full.frames.length, 1);
});

test('gear is archived, numbered and brought back, from either side', async () => {
  const s = await state();
  const [a, b] = s.cameras.filter((c) => c.name === 'XA').sort((x, y) => x.id - y.id);
  assert.deepEqual([a.serial, a.archived, b.serial], [null, 0, 'B2']);
  assert.equal((await push({ id: 'g1', type: 'gear', kind: 'cameras', gear_id: b.id, archived: 1 }))[0].ok, false, 'it has film in it');
  assert.ok((await push({ id: 'g2', type: 'gear', kind: 'cameras', gear_id: a.id, archived: 1, serial: 'A1' }))[0].ok);
  assert.equal((await push({ id: 'g3', type: 'gear', kind: 'settings', gear_id: 1 }))[0].ok, false);
  assert.deepEqual((await ctx.call('GET', '/api/cameras/loaded')).body.filter((c) => c.name === 'XA').map((c) => c.id), [b.id]);
  const film = (await state()).in_stock.find((r) => r.format === '35mm');
  assert.equal((await ctx.call('POST', `/api/rolls/${film.id}/load`, { camera_id: a.id })).status, 409);
  await ctx.call('PATCH', `/api/cameras/${a.id}`, { archived: false });
  const now = (await state()).cameras.find((c) => c.id === a.id);
  assert.deepEqual([now.archived, now.serial], [0, 'A1']);

  // An archived lens stays on its frames, but new rolls don't start with it.
  await ctx.call('PATCH', `/api/lenses/${lens.id}`, { archived: 1 });
  const inLeica = (await state()).loaded.find((r) => r.camera_id === cam.id);
  assert.equal((await ctx.call('GET', `/api/rolls/${inLeica.id}`)).body.camera.default_lens_id, null);
  assert.equal((await ctx.call('GET', `/api/cameras/${cam.id}`)).body.default_lens_id, lens.id, 'kept for when it is unarchived');
  await ctx.call('PATCH', `/api/lenses/${lens.id}`, { archived: 0 });
});

test('the phone gets the same stats as the desktop', async () => {
  const { stats } = await state();
  const { body: desk } = await ctx.call('GET', '/api/stats?year=latest');
  const { years, ...latest } = desk;
  assert.deepEqual(stats[0], latest);
  assert.equal(stats.at(-1).year, null);
  assert.deepEqual(stats.at(-1).totals, (await ctx.call('GET', '/api/stats')).body.totals);
  assert.ok(years.length);
});

test('restoring a backup keeps the phone paired; removing it cuts it off', async () => {
  const made = ctx.app.backups.create('manual');
  ctx.db.prepare('DELETE FROM sync_op').run();
  ctx.app.backups.restore(made.name);
  assert.equal((await phone('GET', '/sync/state')).status, 200);
  const { devices } = (await ctx.call('GET', '/api/phone')).body;
  assert.equal(devices.length, 1);
  await ctx.call('DELETE', `/api/phone/devices/${devices[0].id}`);
  assert.equal((await phone('GET', '/sync/state')).status, 401);
  const { port } = (await ctx.call('GET', '/api/phone')).body;
  await ctx.call('PUT', '/api/phone', { enabled: false });
  await assert.rejects(phone('GET', '/sync/state'), /ECONNREFUSED/, `port ${port} is closed`);
});
