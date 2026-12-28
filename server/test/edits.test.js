import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { makeApp, readTags } from './helpers.js';
import { NONE, bend, cleanEdit, cropOf, develop, inside, liftOf, moveMarks, sizeOf, toneOf } from '../src/develop.js';

const edit = (e) => ({ ...NONE, ...e });
/** A picture whose red says how far across and green how far down. */
const ramp = (w, h, Type = Uint8Array) => {
  const top = Type === Uint16Array ? 65535 : 255, data = new Type(w * h * 3);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 3) { data[i] = x / (w - 1) * top; data[i + 1] = y / (h - 1) * top; data[i + 2] = top / 2; }
  return { data, width: w, height: h };
};
const px = (p, x, y) => [...p.data.subarray((y * p.width + x) * 3, (y * p.width + x) * 3 + 3)];
const near = (a, b, by = 2) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${a} is not ${b}`));

/* ---------- The sums ---------- */

test('an edit that changes nothing gives back the same picture', async () => {
  for (const Type of [Uint8Array, Uint16Array]) { const src = ramp(60, 40, Type); assert.deepEqual((await develop(src, edit({}))).data, src.data); }
});

test('turning, flipping and cropping move every pixel to the right place', async () => {
  const src = ramp(60, 40);
  const right = await develop(src, edit({ q: 1 }));
  assert.deepEqual([right.width, right.height], [40, 60]);
  assert.deepEqual(px(right, 39, 0), px(src, 0, 0), 'the top left goes to the top right');
  assert.deepEqual(px(await develop(src, edit({ q: 3 })), 0, 59), px(src, 0, 0));
  assert.deepEqual(px(await develop(src, edit({ q: 2 })), 59, 39), px(src, 0, 0));
  assert.deepEqual(px(await develop(src, edit({ fl: 1 })), 59, 0), px(src, 0, 0));
  const part = await develop(src, edit({ c: { x: -15 / 60, y: 0, w: .5, h: 20 / 60 } }));
  assert.deepEqual([part.width, part.height], [30, 20]);
  assert.deepEqual(px(part, 0, 0), px(src, 0, 10));
});

test('straightening turns the picture clockwise about its middle', async () => {
  const src = ramp(300, 200), out = await develop(src, edit({ an: 10 }));
  near(px(out, out.width >> 1, out.height >> 1), px(src, 150, 100));
  // The spot 60 right of the middle comes from the left end of a line that slopes up in the scan.
  const a = 10 * Math.PI / 180;
  near(px(out, (out.width >> 1) + 60, out.height >> 1), px(src, Math.round(150 + 60 * Math.cos(a)), Math.round(100 - 60 * Math.sin(a))), 3);
});

test('a crop never shows an empty corner', () => {
  for (const shape of [2 / 3, 1.5, 1]) for (const q of [0, 1]) for (const an of [-15, -3, .5, 15]) for (const c of [null, { x: .2, y: -.1, w: .9, h: .5 }, { x: .49, y: .49, w: .3, h: .3 }]) {
    const e = edit({ q, an, c }), r = cropOf(e, shape);
    assert.ok(inside(r, an, sizeOf(e, shape)) && r.w > .05 && r.h > .05, JSON.stringify({ shape, e, r }));
  }
});

test('light and colour go the right way and never turn round', async () => {
  const grey = { data: new Uint8Array(3 * 100).fill(110), width: 10, height: 10 };
  const [r, , b] = px(await develop(grey, edit({ te: 60 })), 5, 5);
  assert.ok(r > 110 && b < 110, 'warmer');
  assert.ok(px(await develop(grey, edit({ ex: 1 })), 5, 5)[0] > 140);
  const bw = px(await develop(ramp(60, 40), edit({ bw: 1 })), 50, 3);
  assert.ok(bw[0] === bw[1] && bw[1] === bw[2]);
  // Something brighter in the scan is never darker in the edit.
  for (const e of [{ hi: -100 }, { hi: 100 }, { sh: -100 }, { sh: 100 }, { hi: -100, sh: 100 }, { co: 100 }, { co: -100 }, { cu: [.2, .2, .2, .9, 1] }]) {
    const lift = liftOf(edit(e)), tone = toneOf(edit(e));
    for (let i = 1, was = 0; i <= 200; i++) { const l = i / 200, now = tone(l * lift(l)); assert.ok(now >= was - 1e-3, `${JSON.stringify(e)} at ${l}`); was = now; }
  }
  const f = bend([.1, .3, .5, .6, 1]);
  for (const [i, v] of [.1, .3, .5, .6, 1].entries()) assert.ok(Math.abs(f(i / 4) - v) < 1e-9);
});

test('sharpening makes an edge stand out, and grain leaves the brightness alone', async () => {
  const w = 1200, data = new Uint8Array(w * 40 * 3);
  for (let i = 0; i < data.length; i++) data[i] = (Math.floor(i / 3) % w) < w / 2 ? 90 : 160;
  const src = { data, width: w, height: 40 }, sharper = await develop(src, edit({ sp: 100 }));
  assert.ok(px(sharper, w / 2 - 1, 20)[0] < 85 && px(sharper, w / 2, 20)[0] > 165);
  assert.deepEqual(px(sharper, 100, 20), [90, 90, 90]);
  const grainy = await develop(src, edit({ gr: 100 })), left = Array.from({ length: 500 * 40 }, (_, i) => px(grainy, i % 500, Math.floor(i / 500))[0]);
  const mean = left.reduce((a, b) => a + b) / left.length;
  assert.ok(Math.abs(mean - 90) < 1.5, `mean ${mean}`);
  assert.ok(new Set(left).size > 15);
});

test('anything odd sent as an edit is made safe', () => {
  assert.equal(cleanEdit(null), null);
  assert.equal(cleanEdit({ ex: 0, gs: 80 }), null, 'grain size alone changes nothing');
  const e = cleanEdit({ ex: 99, co: 'x', hi: NaN, q: -1, cu: [.5, .2, 2, .1, 1], c: { x: 0, y: 0, w: 'a', h: 1 }, ratio: 'toString', evil: 1 });
  assert.deepEqual([e.ex, e.co, e.hi, e.q, e.cu, e.c, e.ratio, e.evil], [2, 0, 0, 3, [.5, .5, 1, 1, 1], null, 'Original', undefined]);
});

test('marks from a tablet stay on the same spot of the picture', () => {
  const shape = 2 / 3, dot = [{ c: 'red', t: 'pen', w: .02, p: [[.5, shape / 2, 1]] }], box = [{ c: 'red', t: 'crop', w: .01, p: [[.1, .1, 1], [.4, .3, 1]] }];
  const at = (m) => m[0].p[0].slice(0, 2).map((v) => Math.round(v * 1000) / 1000);
  assert.equal(moveMarks(dot, null), dot);
  assert.deepEqual(at(moveMarks(dot, edit({ q: 1, shape }))), [.5, .75]);
  assert.deepEqual(at(moveMarks(dot, edit({ c: { x: .25, y: 0, w: .5, h: shape }, shape }))), [0, .667]);
  assert.equal(moveMarks(dot, edit({ c: { x: .25, y: 0, w: .5, h: shape }, shape }))[0].w, .04);
  assert.equal(moveMarks(box, edit({ fl: 1, shape }))[0].t, 'crop');
  assert.equal(moveMarks(box, edit({ an: 3, shape }))[0].p.length, 5, 'a box that is no longer level is drawn as lines');
});

/* ---------- Saving, previews and exports ---------- */

let ctx, roll, scans;
const save = (edits) => ctx.call('PUT', '/api/scans/edits', { edits });
const pic = (id, q = '', headers) => ctx.app.inject({ method: 'GET', url: `/api/files/${id}/preview?${q}`, headers });
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(path.join(ctx.photos, f))).digest('hex');

before(async () => {
  ctx = await makeApp();
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  const stock = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name === 'Portra 400');
  const camera = (await ctx.call('POST', '/api/cameras', { name: 'Olympus OM-1', make: 'OLYMPUS', model: 'OM-1', format: '35mm' })).body;
  const dir = path.join(ctx.photos, '2026', 'pier'); fs.mkdirSync(dir, { recursive: true });
  const { data } = ramp(600, 400);
  await sharp(data, { raw: { width: 600, height: 400, channels: 3 } }).withMetadata({ exif: { IFD0: { Copyright: 'Someone', Make: 'FUJIFILM' } } }).jpeg({ quality: 95 }).toFile(path.join(dir, 'a1.jpg'));
  await sharp(ramp(600, 400, Uint16Array).data, { raw: { width: 600, height: 400, channels: 3 } }).toColourspace('rgb16').withIccProfile('srgb').tiff({ compression: 'lzw' }).toFile(path.join(dir, 'a2.tif'));
  await sharp({ create: { width: 300, height: 450, channels: 3, background: '#777' } }).toColourspace('b-w').jpeg().toFile(path.join(dir, 'a3.jpg'));
  const r = await ctx.call('POST', '/api/library/import', { in_place: '2026/pier', new_roll: { stock_id: stock.id, format: '35mm', camera_id: camera.id, loaded_on: '2026-07-01' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  roll = r.body.roll;
  scans = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body.scans;
});
after(async () => { await ctx.app.close(); });

test('an edit is saved, shown in previews, and taken off again', async () => {
  const [a] = scans, before = await pic(a.id);
  assert.equal((await pic(a.id, '', { 'if-none-match': before.headers.etag })).statusCode, 304);
  assert.equal((await save({ [a.id]: { q: 1, bw: 1 } })).status, 200);
  const now = await pic(a.id, '', { 'if-none-match': before.headers.etag });
  assert.equal(now.statusCode, 200, 'the old copy in the browser is no longer right');
  const size = await sharp(now.rawPayload).metadata();
  assert.deepEqual([size.width, size.height], [267, 400]);
  assert.equal((await pic(a.id, 'original=1')).headers.etag, before.headers.etag);
  const byPath = await ctx.app.inject({ url: `/api/fs/preview?path=${encodeURIComponent(a.path)}` });
  assert.equal(byPath.headers.etag, now.headers.etag, 'the Library shows the edit too');
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.scans[0].edit.bw, 1);
  assert.equal((await ctx.call('GET', '/api/library/folder?path=2026/pier')).body.images[0].scan.edit.q, 1);
  await save({ [a.id]: null });
  assert.equal((await pic(a.id)).headers.etag, before.headers.etag);
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.scans[0].edit, null);
});

test('a small crop is as sharp as the scan allows, and grey and 16-bit scans work', async () => {
  const c = { x: .15, y: 0, w: .3, h: .2 };
  await save(Object.fromEntries(scans.map((s) => [s.id, { c, ex: .1 }])));
  for (const s of scans) {
    const r = await pic(s.id, 'size=large'), m = await sharp(r.rawPayload).metadata();
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(Math.abs(m.width - (s.path.endsWith('a3.jpg') ? 135 : 180)) <= 1, `${s.path} ${m.width}`);
  }
  await save(Object.fromEntries(scans.map((s) => [s.id, null])));
});

test('copying to several frames is all or nothing', async () => {
  assert.equal((await save({ [scans[0].id]: { ex: 1 }, 9999: { ex: 1 } })).status, 404);
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.scans[0].edit, null);
  assert.equal((await save({})).status, 400);
});

test('looks keep light, colour and detail, but never a crop', async () => {
  const l = (await ctx.call('POST', '/api/looks', { name: ' Warm ', settings: { te: 20, q: 2, an: 4 } })).body;
  assert.equal(l.name, 'Warm');
  assert.equal(l.settings.te, 20);
  assert.ok(!('q' in l.settings) && !('an' in l.settings));
  assert.equal((await ctx.call('POST', '/api/looks', { name: 'x', settings: { q: 1 } })).status, 400);
  assert.equal((await ctx.call('POST', '/api/looks', { name: '', settings: { te: 1 } })).status, 400);
  assert.equal((await ctx.call('DELETE', `/api/looks/${l.id}`)).status, 204);
  assert.equal((await ctx.call('POST', '/api/looks', l)).body.id, l.id, 'Undo puts it back where it was');
  assert.equal((await ctx.call('GET', '/api/looks')).body.length, 1);
});

test('exports are new files with the film details, and the scans are never touched', async () => {
  const was = scans.map((s) => hash(s.path)), ids = scans.map((s) => s.id);
  await save({ [ids[0]]: { an: 2, ex: .3 }, [ids[1]]: { q: 1 } });
  const one = (await ctx.call('POST', '/api/scans/export', { scan_ids: ids, type: 'jpeg', edge: 300 })).body;
  assert.deepEqual(one, { files: ['2026/pier/Edited/a1_edit.jpg', '2026/pier/Edited/a2_edit.jpg', '2026/pier/Edited/a3_edit.jpg'], failed: [] });
  const tags = readTags(path.join(ctx.photos, one.files[0]));
  assert.equal(tags['IFD0:Make'], 'OLYMPUS');
  assert.equal(tags['IFD0:Copyright'], 'Someone');
  assert.equal(Math.max(...Object.values(await sharp(path.join(ctx.photos, one.files[0])).metadata().then(({ width, height }) => ({ width, height })))), 300);
  const two = (await ctx.call('POST', '/api/scans/export', { scan_ids: [ids[1]], type: 'tiff' })).body;
  assert.deepEqual(two.files, ['2026/pier/Edited/a2_edit.tif']);
  const tiff = await sharp(path.join(ctx.photos, two.files[0])).metadata();
  assert.equal((await sharp(path.join(ctx.photos, scans[1].path)).metadata()).depth, 'ushort');
  assert.deepEqual([tiff.width, tiff.height, tiff.depth, tiff.hasProfile], [400, 600, 'ushort', true]);
  const again = (await ctx.call('POST', '/api/scans/export', { scan_ids: [ids[1]], type: 'tiff' })).body;
  assert.deepEqual(again.files, ['2026/pier/Edited/a2_edit-2.tif'], 'an earlier export is kept');
  await save({ [ids[0]]: null });
  const plain = (await ctx.call('POST', '/api/scans/export', { scan_ids: [ids[0]], type: 'tiff' })).body.files[0];
  assert.equal((await sharp(path.join(ctx.photos, plain)).metadata()).depth, 'ushort', 'a TIFF is 16-bit from any scan');
  assert.deepEqual(scans.map((s) => hash(s.path)), was);
  await ctx.call('POST', '/api/library/sync');
  assert.equal((await ctx.call('GET', `/api/rolls/${roll.id}`)).body.scans.length, 3, 'copies are not taken for more frames');
  assert.deepEqual(fs.readdirSync(path.join(ctx.config.dataDir, 'thumbs')).filter((f) => f.startsWith('export')), []);
});

test('a scan that has gone is reported, and the others still export', async () => {
  fs.renameSync(path.join(ctx.photos, scans[2].path), path.join(ctx.photos, 'away.jpg'));
  const r = (await ctx.call('POST', '/api/scans/export', { scan_ids: [scans[2].id, scans[0].id], type: 'jpeg', edge: 200 })).body;
  assert.equal(r.files.length, 1);
  assert.equal(r.failed[0].path, scans[2].path);
  fs.renameSync(path.join(ctx.photos, 'away.jpg'), path.join(ctx.photos, scans[2].path));
});

test('forgetting a scan takes its edit with it', async () => {
  await ctx.call('DELETE', `/api/scans/${scans[0].id}`);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) FROM scan_edit WHERE scan_id = ?').pluck().get(scans[0].id), 0);
});

test('colours come out as they were, from 8-bit and 16-bit scans with and without a profile', async () => {
  const patches = [[0, 255, 127], [255, 0, 0], [30, 60, 200], [128, 128, 128], [250, 240, 200], [40, 20, 10]];
  const strip = (T, k) => sharp(T.from(patches.flatMap((c) => Array(400).fill(c).flat()).map((v) => v * k)), { raw: { width: 20, height: 120, channels: 3 } });
  const seen = async (img) => { const { data } = await img.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }); return patches.map((_, i) => [...data.subarray((i * 400 + 210) * 3, (i * 400 + 210) * 3 + 3)]); };
  const was = scans[1].path, file = path.join(ctx.photos, was), kept = fs.readFileSync(file);
  const wide = await sharp(await strip(Uint8Array, 1).png().toBuffer()).withIccProfile('p3').tiff({ compression: 'lzw' }).toBuffer();
  const deep = await strip(Uint16Array, 257).toColourspace('rgb16').tiff({ compression: 'lzw' }).toBuffer();
  const deepWide = await sharp(deep).toColourspace('rgb16').withIccProfile('p3').tiff({ compression: 'lzw' }).toBuffer();
  await save({ [scans[1].id]: null });
  for (const [name, scan] of Object.entries({ plain: await strip(Uint8Array, 1).tiff({ compression: 'lzw' }).toBuffer(), wide, deep, deepWide })) {
    fs.writeFileSync(file, scan);
    const want = await seen(sharp(scan));
    for (const type of ['tiff', 'jpeg']) {
      const r = (await ctx.call('POST', '/api/scans/export', { scan_ids: [scans[1].id], type })).body;
      const made = sharp(path.join(ctx.photos, r.files[0]), { ignoreIcc: true }); // the numbers as written, which are sRGB
      assert.match((await made.metadata()).icc.toString('latin1'), /s\0?R\0?G\0?B/, `${name} ${type} says it's sRGB`);
      const got = await seen(made);
      assert.ok(got.flat().every((v, i) => Math.abs(v - want.flat()[i]) <= (type === 'jpeg' ? 4 : 2)), `${name} ${type}: ${JSON.stringify(got)} for ${JSON.stringify(want)}`);
    }
  }
  fs.writeFileSync(file, kept);
});
