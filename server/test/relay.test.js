import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import sharp from 'sharp';
import { makeApp } from './helpers.js';
import { boxId, open, seal } from '../src/sync/box.js';
import { relayUrl } from '../src/sync/relay.js';

const token = 'phone-token', hash = crypto.createHash('sha256').update(token).digest('hex');
// The relay is PHP, as that's what most web hosting runs. Without it (it's always there in CI) these are skipped.
const skip = !process.env.CI && spawnSync('php', ['-v']).error ? 'PHP isn\'t installed' : false;
let ctx, web, url, dir, roll, cam, KEY;
const ok = async (...a) => { const r = await ctx.call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const ask = (what, file, { body, key = KEY, box = boxId(hash), seen = '' } = {}) => fetch(`${url}?${new URLSearchParams({ do: what, box, file, seen })}`, {
  method: ['get', 'hello'].includes(what) ? 'GET' : 'POST', body, headers: { 'x-glassine-key': key } });
const leave = (msg) => ask('put', 'phone', { body: seal(hash, 'phone', Buffer.from(JSON.stringify(msg))) });
const read = async () => JSON.parse(open(hash, 'computer', Buffer.from(await (await ask('get', 'computer')).arrayBuffer())));
const collect = async () => { await ctx.app.phone.relay.sync(); return read(); };
const stored = () => { const d = fs.readdirSync(dir).find((f) => f.startsWith('.glassine-')); return d && path.join(dir, d); };

before(async () => {
  if (skip) return;
  ctx = await makeApp({ fileDb: true });
  Object.assign(ctx.config, { syncPort: 0, syncHost: '127.0.0.1' });
  dir = path.join(ctx.tmp, 'website');
  fs.mkdirSync(dir);
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  web = spawn('php', ['-d', 'post_max_size=20M', '-S', `127.0.0.1:${port}`, '-t', dir], { stdio: 'ignore' });
  url = `http://127.0.0.1:${port}/glassine-relay.php`;
  for (let i = 0; i < 100 && !(await fetch(url).catch(() => null)); i++) await new Promise((r) => { setTimeout(r, 50); });
  const hp5 = (await ok('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  cam = await ok('POST', '/api/cameras', { name: 'Leica M4', format: '35mm' });
  [roll] = await ok('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1 });
  ctx.db.prepare('INSERT INTO sync_device (name, token_hash) VALUES (?, ?)').run('Phone', hash);
});
after(async () => { web?.kill(); await ctx?.app.close(); });

test('cloud sync is off until it is turned on, and saved only once the website answers', { skip }, async () => {
  assert.equal((await ctx.call('PUT', '/api/phone/relay', { enabled: true })).status, 409, 'iPhone sync is off');
  let s = await ok('PUT', '/api/phone', { enabled: true });
  assert.deepEqual([s.relay.enabled, s.relay.url], [false, null]);
  s = await ok('PUT', '/api/phone/relay', { enabled: true });
  assert.deepEqual([s.relay.enabled, s.relay.url], [true, null]);
  assert.match((await ctx.call('PUT', '/api/phone/relay', { url })).body.error, /no Glassine file/);
  const file = await ctx.app.inject('/api/phone/relay/file');
  assert.match(file.headers['content-disposition'], /glassine-relay\.php/);
  KEY = ctx.app.phone.relay.key;
  assert.ok(!file.body.includes(KEY), 'only a fingerprint of the key');
  fs.writeFileSync(path.join(dir, 'glassine-relay.php'), file.body.replace(/KEY_SHA256 = '\w+'/, `KEY_SHA256 = '${'0'.repeat(64)}'`));
  assert.match((await ctx.call('PUT', '/api/phone/relay', { url })).body.error, /different key/);
  fs.writeFileSync(path.join(dir, 'glassine-relay.php'), file.body);
  assert.match((await ctx.call('PUT', '/api/phone/relay', { url: 'http://example.com' })).body.error, /https/);
  s = await ok('PUT', '/api/phone/relay', { url: url.replace('/glassine-relay.php', '') });
  assert.deepEqual([s.relay.url, s.relay.error], [url, null]);
  assert.ok(!JSON.stringify(s).includes(KEY));
  assert.equal(relayUrl('example.com/film/'), 'https://example.com/film/glassine-relay.php');
});

test('the website file needs the key, and keeps to its own folder', { skip }, async () => {
  assert.match(await (await fetch(url)).text(), /running/);
  assert.equal((await ask('get', 'phone', { key: 'nope' })).status, 401);
  for (const bad of ['../x', '.htaccess', 'x.php', 'phone/../../x', 'phone\n', '']) assert.equal((await ask('put', bad, { body: 'x' })).status, 400, bad);
  assert.equal((await ask('put', 'phone', { body: 'x', box: '../../x' })).status, 400);
  assert.equal((await ask('put', 'phone', { body: Buffer.alloc(16 * 1024 * 1024 + 1) })).status, 413);
  await ask('put', 'phone', { body: 'hello' });
  const r = await ask('get', 'phone');
  assert.equal(await r.text(), 'hello');
  assert.equal((await ask('get', 'phone', { seen: r.headers.get('x-glassine-tag') })).status, 204);
  assert.equal((await ask('delete', 'phone')).status, 204);
  assert.equal((await ask('get', 'phone')).status, 404);
  assert.match(fs.readFileSync(path.join(stored(), '.htaccess'), 'utf8'), /denied/);
});

test('changes left by the phone are applied once, and answered', { skip }, async () => {
  const ref = { roll_id: roll.id, stock_id: roll.stock_id };
  const photo = `${'a'.repeat(32)}.jpg`;
  const ops = [
    { id: 'r1', type: 'load', ...ref, camera_id: cam.id, shot_iso: 400, date: '2026-12-20T09:00:00' },
    { id: 'r2', type: 'frame', ...ref, client_id: 'c1', number: 1, aperture: 4, focus: '2', exposure_mode: 'manual' },
    { id: 'r3', type: 'exposure', ...ref, client_id: 'x1', number: 1, aperture: 8 },
    { id: 'r4', type: 'finish', roll_id: 999, stock_id: 1 },
  ];
  await leave({ ops, photos: [{ client_id: 'c1', file: photo }] });
  let got = await collect();
  assert.deepEqual(got.results.map((r) => [r.id, r.ok]), [['r1', true], ['r2', true], ['r3', true], ['r4', false]]);
  assert.deepEqual(got.photos, [], 'the photo is still on its way');
  assert.deepEqual([got.state.loaded[0].frames[0].exposures[0].aperture, got.state.relay.key], [8, KEY]);

  const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#888' } }).jpeg().toBuffer();
  await ask('put', `photo-${photo}`, { body: seal(hash, `photo-${photo}`, jpeg) });
  got = await collect();
  assert.deepEqual(got.photos, [{ file: photo, ok: true }]);
  assert.equal(got.state.loaded[0].frames[0].has_photo, 1);
  assert.equal((await ask('get', `photo-${photo}`)).status, 404, 'collected');

  // An old message read again, as after a restart, doesn't undo what was changed here since.
  const frame = (await ok('GET', `/api/rolls/${roll.id}`)).frames[0];
  await ok('PATCH', `/api/frames/${frame.id}`, { aperture: 5.6 });
  ctx.app.phone.relay.boxes.clear();
  got = await collect();
  assert.equal(got.results.filter((r) => r.ok).length, 3);
  assert.deepEqual(got.photos, [{ file: photo, ok: true }]);
  assert.equal(got.state.loaded[0].frames[0].aperture, 5.6);
});

test('changes made on the computer are left for the phone, and only then', { skip }, async () => {
  const before = (await collect()).at;
  assert.equal((await collect()).at, before, 'nothing changed, so nothing was sent');
  await ok('POST', '/api/lenses', { name: 'Summaron 35' });
  const got = await collect();
  assert.ok(got.at > before);
  assert.ok(got.state.lenses.some((l) => l.name === 'Summaron 35'));
});

test('nothing on the website is readable, and swapped files are ignored', { skip }, async () => {
  const box = path.join(stored(), boxId(hash));
  const files = fs.readdirSync(box);
  assert.ok(files.includes('computer'));
  assert.ok(!files.some((f) => fs.readFileSync(path.join(box, f)).includes('Leica')));
  await ask('put', 'phone', { body: seal(hash, 'computer', Buffer.from('{"ops":[]}')) });
  await ctx.app.phone.relay.sync();
  assert.equal(ctx.app.phone.relay.error, null);
});

test('photos are collected a few at a time, and a busy website is left alone for a while', { skip }, async () => {
  const relay = ctx.app.phone.relay;
  const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#888' } }).jpeg().toBuffer();
  const files = [...'bcdef0'].map((c) => `${c.repeat(32)}.jpg`);
  for (const f of files) await ask('put', `photo-${f}`, { body: seal(hash, `photo-${f}`, jpeg) });
  await leave({ id: 'm2', ops: [], photos: files.map((file) => ({ client_id: 'c1', file })) });
  assert.equal((await collect()).photos.length, 4);
  const got = await collect();
  assert.deepEqual([got.re, got.photos.filter((p) => p.ok).length], ['m2', 6]);
  assert.ok(!fs.readdirSync(path.join(stored(), boxId(hash))).some((f) => f.startsWith('photo-')));

  const real = globalThis.fetch;
  let calls = 0;
  const wait = () => Math.round((relay.busyUntil - Date.now()) / 1000);
  globalThis.fetch = async () => { calls++; return new Response('', { status: 429 }); };
  try {
    await relay.sync();
    assert.match(relay.error, /busy/);
    assert.equal(wait(), 300);
    await relay.sync();
    assert.equal(calls, 1, 'nothing is asked while waiting');
    relay.busyUntil = 0;
    await relay.sync();
    assert.equal(wait(), 600, 'longer after each one');
    globalThis.fetch = async () => new Response('', { status: 503, headers: { 'retry-after': '800' } });
    relay.busyUntil = 0;
    await relay.sync();
    assert.equal(wait(), 900, 'never more than 15 minutes');
  } finally { globalThis.fetch = real; relay.busyUntil = 0; }
  await relay.sync();
  assert.deepEqual([relay.error, relay.strikes], [null, 0]);
});

test('it asks less often when nothing is happening', { skip }, async () => {
  const relay = ctx.app.phone.relay;
  await leave({ id: 'm3', ops: [], photos: [] });
  await relay.sync();
  relay.asked = [];
  const after = (s) => relay.due(relay.last + s * 1000);
  assert.deepEqual([after(59), after(60)], [false, true], 'soon again after hearing from the phone');
  for (let i = 0; i < 5; i++) await relay.sync();
  assert.equal(after(150), false, 'too many requests lately');
  assert.deepEqual([after(299), after(300)], [false, true]);
  relay.asked = [];
  await ok('POST', '/api/lenses', { name: 'Elmar 90' });
  assert.deepEqual([after(119), after(120)], [false, true], 'sooner for a change made here');
});

test('the Sync button syncs at once, but not too often', { skip }, async () => {
  const relay = ctx.app.phone.relay;
  relay.asked = [];
  const ref = { roll_id: roll.id, stock_id: roll.stock_id };
  await leave({ id: 'm4', ops: [{ id: 'r9', type: 'frame', ...ref, client_id: 'c9', number: 9 }], photos: [] });
  assert.equal((await ok('POST', '/api/phone/relay/sync')).received, 1);
  assert.ok((await ok('GET', `/api/rolls/${roll.id}`)).frames.some((f) => f.number === 9));
  assert.equal((await ok('POST', '/api/phone/relay/sync')).received, 0);
  relay.asked = Array(8).fill(Date.now());
  const r = await ctx.call('POST', '/api/phone/relay/sync');
  assert.equal(r.status, 429);
  assert.match(r.body.error, /in a minute/);
  relay.asked = [];
});

test('turning it off takes everything off the website and tells the phone', { skip }, async () => {
  let s = await ok('PUT', '/api/phone/relay', { enabled: false });
  assert.deepEqual([s.relay.enabled, s.relay.url], [false, url], 'the address is kept for next time');
  const box = path.join(stored(), boxId(hash));
  assert.deepEqual(fs.readdirSync(box), ['computer']);
  assert.deepEqual(Object.keys(await read()), ['at', 'off']);
  await ctx.app.phone.relay.sync();
  assert.equal((await read()).off, true, 'nothing more is sent');

  s = await ok('PUT', '/api/phone/relay', { enabled: true });
  assert.ok((await collect()).state);
  await ok('DELETE', `/api/phone/devices/${s.devices[0].id}`);
  assert.ok(!fs.existsSync(box), 'removing the phone empties its box');
  ctx.db.prepare('INSERT INTO sync_device (name, token_hash) VALUES (?, ?)').run('Phone', hash);
  web.kill();
  await new Promise((r) => { web.once('exit', r); });
  await ctx.app.phone.relay.sync();
  assert.match(ctx.app.phone.relay.error, /didn't answer/);
});
