import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import sharp from 'sharp';
import { makeApp } from './helpers.js';
import { phoneState } from '../src/sync/ops.js';
import { cleanMarks } from '../src/sync/marks.js';

let ctx, token, link, roll, ref;

const ask = (method, url, body, auth = token) => new Promise((resolve, reject) => {
  const data = body && JSON.stringify(body);
  const req = https.request({ host: '127.0.0.1', port: link.get('p'), method, path: url, rejectUnauthorized: false, agent: false,
    headers: { ...(data && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...(auth && { authorization: `Bearer ${auth}` }) } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c)).on('end', () => {
      const all = Buffer.concat(chunks);
      resolve({ status: res.statusCode, type: res.headers['content-type'], body: /json/.test(res.headers['content-type']) ? JSON.parse(all) : all });
    });
  });
  req.on('error', reject);
  req.end(data);
});
const push = async (...ops) => (await ask('POST', '/sync/push', { ops })).body.results;
const sheet = async () => (await ask('GET', `/sync/sheets/${roll.id}`)).body;
const line = { c: 'red', t: 'pen', w: 0.02, p: [[0.1, 0.1, 0.5], [0.4, 0.3, 1]] };
const box = { c: 'yellow', t: 'crop', w: 0.01, p: [[0.1, 0.1, 1], [0.9, 0.6, 1]] };

before(async () => {
  ctx = await makeApp({ fileDb: true });
  Object.assign(ctx.config, { syncPort: 0, syncHost: '127.0.0.1' });
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  const hp5 = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name === 'HP5 Plus');
  const lens = (await ctx.call('POST', '/api/lenses', { name: '50mm f/2' })).body;
  const cam = (await ctx.call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm' })).body;
  [roll] = (await ctx.call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1 })).body;
  await ctx.call('POST', `/api/rolls/${roll.id}/load`, { camera_id: cam.id, shot_iso: 400 });
  for (const number of [1, 2, 3]) await ctx.call('POST', `/api/rolls/${roll.id}/frames`, { number, lens_id: lens.id, aperture: 4 });
  fs.mkdirSync(path.join(ctx.photos, 'r1'));
  for (const n of [1, 2]) await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#884422' } }).jpeg().toFile(path.join(ctx.photos, 'r1', `${n}.jpg`));
  await ctx.call('PUT', '/api/phone', { enabled: true });
  link = new URL((await ctx.call('POST', '/api/phone/pair')).body.url).searchParams;
  token = (await ask('POST', '/sync/pair', { code: link.get('c'), name: 'Test iPad' }, null)).body.token;
  assert.deepEqual((await ask('GET', '/sync/sheets')).body.sheets, [], 'nothing is scanned yet');
  assert.equal((await ctx.call('POST', `/api/rolls/${roll.id}/scans/commit`, { folder: 'r1', mark_scanned: true })).status, 200);
  ref = { roll_id: roll.id, stock_id: roll.stock_id };
});
after(async () => { await ctx.app.close(); });

test('the iPad gets scanned rolls and smaller copies of their scans', async () => {
  assert.equal((await ask('GET', '/sync/state')).body.sheets, 1);
  const [s] = (await ask('GET', '/sync/sheets')).body.sheets;
  assert.deepEqual([s.id, s.film, s.camera, s.frames, s.marked], [roll.id, 'Ilford HP5 Plus', 'Leica M4', 2, 0]);
  const { frames } = await sheet();
  assert.deepEqual(frames.map((f) => [f.number, f.aperture, f.lens, f.marks]), [[1, 4, '50mm f/2', []], [2, 4, '50mm f/2', []]], 'frame 3 has no scan');
  assert.ok(frames.every((f) => f.version && !('path' in f)));
  for (const [size, width] of [['print', 800], ['large', 1600], ['../..', 800]]) {
    const r = await ask('GET', `/sync/scans/${frames[0].scan_id}?size=${size}`);
    assert.deepEqual([r.status, r.type, (await sharp(r.body).metadata()).width], [200, 'image/jpeg', width]);
  }
});

test('nothing is sent without pairing, or for a roll without scans', async () => {
  for (const url of ['/sync/sheets', `/sync/sheets/${roll.id}`, '/sync/scans/1']) assert.equal((await ask('GET', url, null, 'nope')).status, 401);
  assert.equal((await ask('GET', '/sync/sheets/999')).status, 404);
  assert.equal((await ask('GET', '/sync/scans/999')).status, 404);
  assert.ok(!('sheets' in phoneState(ctx.db)), 'cloud sync says nothing about contact sheets');
});

test('marks are kept with the frame, and the latest wins', async () => {
  const [f] = (await sheet()).frames;
  const op = { type: 'marks', ...ref, frame_id: f.id };
  assert.deepEqual((await push({ id: 'k1', ...op, marks: [line, box], at: 2000 })).map((r) => r.ok), [true]);
  assert.deepEqual((await sheet()).frames[0].marks, [line, box]);
  assert.equal((await ask('GET', '/sync/sheets')).body.sheets[0].marked, 1);
  assert.equal((await push({ id: 'k2', ...op, marks: [], at: 1000 }))[0].ok, true);
  assert.equal((await sheet()).frames[0].marks.length, 2, 'an older change from another iPad');
  await push({ id: 'k3', ...op, marks: [line], at: 3000 });
  const { frames } = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  assert.deepEqual(JSON.parse(frames[0].marks), [line], 'the computer has them too');

  // Clearing the frame's details leaves the marks. Deleting it takes them, until that's undone.
  await ctx.call('POST', '/api/frames/delete', { frame_ids: [f.id], details_only: true });
  assert.equal((await sheet()).frames[0].marks.length, 1);
  const { undo } = (await ctx.call('POST', '/api/frames/delete', { frame_ids: [f.id] })).body;
  assert.equal((await push({ id: 'k4', ...op, marks: [], at: 4000 }))[0].ok, false);
  await ctx.call('POST', '/api/frames/undelete', { undo });
  assert.equal((await sheet()).frames[0].marks.length, 1);

  await push({ id: 'k5', ...op, marks: [], at: 5000 });
  assert.equal(ctx.db.prepare('SELECT marks FROM frame WHERE id = ?').pluck().get(f.id), null);
});

test('picks, rejects and stars are saved to the library', async () => {
  const [f, g] = (await sheet()).frames;
  assert.ok((await push({ id: 'r1', type: 'rate', ...ref, frame_id: f.id, flag: 1 }, { id: 'r2', type: 'rate', ...ref, frame_id: f.id, rating: 4 })).every((r) => r.ok));
  const { body } = await ctx.call('GET', `/api/rolls/${roll.id}`);
  assert.deepEqual([body.frames[0].flag, body.frames[0].rating], [1, 4], 'one leaves the other alone');
  const bad = await push({ id: 'r3', type: 'rate', ...ref, frame_id: g.id, rating: 9 }, { id: 'r4', type: 'rate', ...ref, frame_id: 999, rating: 1 }, { id: 'r5', type: 'rate', roll_id: roll.id, stock_id: -1, frame_id: g.id, rating: 1 });
  assert.deepEqual(bad.map((r) => r.ok), [false, false, false]);
});

test('marks that cannot be read are refused, not saved', () => {
  assert.deepEqual(cleanMarks([{ ...line, extra: 1, p: [[0.123456, 0.2]] }]), [{ ...line, p: [[0.1235, 0.2, 1]] }]);
  for (const m of [null, {}, [null], [{ ...line, c: 'blue' }], [{ ...line, t: 'text' }], [{ ...line, p: [] }], [{ ...line, p: [['a', 1, 1]] }], [{ ...line, p: [[1e9, 0, 1]] }],
    [{ ...line, w: 0 }], [{ ...box, p: [[0, 0, 1]] }], [{ ...line, p: Array(100001).fill([0, 0, 1]) }]]) assert.equal(cleanMarks(m), null);
});
