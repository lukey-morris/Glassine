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
