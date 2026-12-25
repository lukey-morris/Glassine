// CSV export and raw scans.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { makeApp } from './helpers.js';
import { COLUMNS } from '../src/csv.js';
import { pickImages } from '../src/paths.js';

let ctx, hp5, cam, lens;
const ok = async (...a) => { const r = await ctx.call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const loadedRoll = async (o = {}) => {
  const [r] = await ok('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1 });
  const c = await ok('POST', '/api/cameras', { name: `Body ${r.id}`, format: '35mm', ...o });
  return ok('POST', `/api/rolls/${r.id}/load`, { camera_id: c.id, date: '2026-12-02T10:00:00' });
};
const detail = (id) => ok('GET', `/api/rolls/${id}`);
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const tags = (f) => JSON.parse(execFileSync('exiftool', ['-config', ctx.config.exiftoolConfig, '-j', '-G1', '-n', f]).toString())[0];
const jpeg = (w, h, colour) => sharp({ create: { width: w, height: h, channels: 3, background: colour } }).jpeg().toBuffer();

/** Like a camera's raw file: read as a TIFF it's a 160 px green thumbnail, with a bigger red JPEG inside, and lying on its side. */
async function rawScan(file, { edge = 1200 } = {}) {
  const thumb = Buffer.alloc(160 * 120 * 3);
  for (let i = 1; i < thumb.length; i += 3) thumb[i] = 255;
  const big = await jpeg(edge, edge * 0.75, '#ff0000'), make = Buffer.from('NIKON\0'), bits = Buffer.from([8, 0, 8, 0, 8, 0]);
  const parts = [make, bits, thumb, big], at = [];
  let pos = 8;
  for (const p of parts) { at.push(pos); pos += p.length + (p.length % 2); }
  const LONG = 4, SHORT = 3, ASCII = 2;
  const ifd = (entries) => {
    const b = Buffer.alloc(2 + entries.length * 12 + 4);
    b.writeUInt16LE(entries.length, 0);
    entries.forEach(([tag, type, count, value], i) => { const o = 2 + i * 12; b.writeUInt16LE(tag, o); b.writeUInt16LE(type, o + 2); b.writeUInt32LE(count, o + 4); b.writeUInt32LE(value, o + 8); });
    return b;
  };
  const sub = ifd([[0x103, SHORT, 1, 6], [0x201, LONG, 1, at[3]], [0x202, LONG, 1, big.length]]);
  const main = ifd([[0xfe, LONG, 1, 1], [0x100, LONG, 1, 160], [0x101, LONG, 1, 120], [0x102, SHORT, 3, at[1]], [0x103, SHORT, 1, 1], [0x106, SHORT, 1, 2], [0x10f, ASCII, 6, at[0]],
    [0x111, LONG, 1, at[2]], [0x112, SHORT, 1, 6], [0x115, SHORT, 1, 3], [0x116, LONG, 1, 120], [0x117, LONG, 1, thumb.length], [0x14a, LONG, 1, pos]]);
  const head = Buffer.from('II*\0\0\0\0\0', 'latin1');
  head.writeUInt32LE(pos + sub.length, 4);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, ...parts.flatMap((p) => (p.length % 2 ? [p, Buffer.alloc(1)] : [p])), sub, main]));
}

/** A small CSV reader, so the test doesn't trust the writer. */
function readCsv(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); i++; }
    else cell += c;
  }
  assert.deepEqual(rows.pop(), []);
  return rows;
}
async function exported(query) {
  const res = await ctx.app.inject({ method: 'GET', url: `/api/export/shots.csv?${query}` });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.body[0], '\ufeff');
  const [head, ...rows] = readCsv(res.body.slice(1));
  assert.deepEqual(head, COLUMNS);
  assert.ok(rows.every((r) => r.length === COLUMNS.length));
  return { res, rows: rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))) };
}

before(async () => {
  ctx = await makeApp();
  await ok('PUT', '/api/settings', { photos_dir: ctx.photos });
  hp5 = (await ok('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  lens = await ok('POST', '/api/lenses', { name: 'Ultron, 35', max_aperture: 1.7 });
});
after(async () => { await ctx.app.close(); });

test('the shot log exports every exposure, and survives a spreadsheet', async () => {
  const roll = await loadedRoll({ default_lens_id: lens.id });
  const f1 = await ok('POST', `/api/rolls/${roll.id}/frames`, { client_id: 'a', number: 1, aperture: 5.6, shutter: '1/8', taken_at: '2026-12-02T11:05:09', lat: -37.8, lng: 144.9, notes: '-1 stop, "Flinders"\nSt', focus: 'inf', assumed: 'aperture,lens_id' });
  await ok('POST', `/api/rolls/${roll.id}/frames`, { client_id: 'b', number: 2, shutter: 'B' });
  await ok('POST', `/api/rolls/${roll.id}/exposures`, { client_id: 'c', number: 1, aperture: 8, shutter: '2' });
  await ok('PATCH', `/api/frames/${f1.id}`, { rating: 4, flag: 1 });
  const { res, rows } = await exported(`id=${roll.id}`);
  assert.match(res.headers['content-disposition'], new RegExp(`Glassine ${roll.code} .*\\.csv`));
  assert.deepEqual(rows.map((r) => [r.Frame, r.Exposure, r.Aperture, r.Shutter]), [['1', '1', '5.6', '1/8 s'], ['1', '2', '8', '2 s'], ['2', '1', '', 'B']]);
  const [r] = rows;
  assert.equal(r.Lens, 'Ultron, 35', "the camera's usual lens, with its comma");
  assert.equal(r.Notes, `'-1 stop, "Flinders"\nSt`, "isn't run as a formula");
  assert.deepEqual([r.Roll, r.Film, r['Shot at ISO'], r.Taken, r['Focus distance (m)'], r.Latitude, r['Carried over'], r.Rating, r.Flag, r.Loaded], [roll.code, 'Ilford HP5 Plus', '400', '2026-12-02 11:05', '∞', '-37.8', 'aperture, lens', '4', 'Pick', '2026-12-02']);
});

test('the export follows the filters on the Rolls page, and a roll without frames still shows', async () => {
  const empty = await loadedRoll();
  await ok('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 1 });
  assert.deepEqual((await exported(`camera=${empty.camera_id}`)).rows.map((r) => [r.Roll, r.Frame]), [[empty.code, '']]);
  const all = (await exported('')).rows.map((r) => r.Roll);
  assert.ok(all.every(Boolean), 'film still in stock is left out');
  assert.deepEqual(all, [...all].sort(), 'oldest first');
  assert.equal((await ctx.call('GET', '/api/export/shots.csv?id=9999')).status, 404);
});

test('a raw file is a scan of its own only without a JPEG, TIFF or DNG of the same name', () => {
  assert.deepEqual(pickImages(['b.RAF', 'a.raf', 'A.jpg', 'c.nef', 'c.tif', 'notes.txt', 'c.xmp']), ['A.jpg', 'b.RAF', 'c.tif']);
});

test('raw scans show their full preview the right way up', async () => {
  const folder = 'raw/look';
  await rawScan(path.join(ctx.photos, folder, 'N1.nef'));
  const res = await ctx.app.inject({ method: 'GET', url: `/api/fs/preview?path=${folder}/N1.nef&size=print` });
  assert.equal(res.statusCode, 200, res.body);
  const { width, height } = await sharp(res.rawPayload).metadata();
  assert.deepEqual([width, height], [600, 800], 'the big picture inside, turned');
  const { dominant } = await sharp(res.rawPayload).stats();
  assert.ok(dominant.r > 200 && dominant.g < 60, "not the file's thumbnail");
});

test("writing a raw scan's details leaves the raw file alone and keeps what its .xmp file had", async () => {
  const roll = await loadedRoll({ default_lens_id: lens.id });
  await ok('POST', `/api/rolls/${roll.id}/frames`, { client_id: 'r1', number: 1, aperture: 5.6, shutter: '1/125', taken_at: '2026-12-02T11:05:09', lat: -37.8, lng: 144.9, notes: 'Pier' });
  const folder = 'raw/write', at = (n) => path.join(ctx.photos, folder, n);
  await rawScan(at('R1.nef')); await rawScan(at('R2.nef'));
  execFileSync('exiftool', ['-q', '-XMP-crs:Exposure2012=+0.50', at('R1.xmp')]);
  await ok('POST', `/api/rolls/${roll.id}/scans/commit`, { folder });
  const before = [sha(at('R1.nef')), sha(at('R2.nef'))];
  assert.deepEqual((await ok('POST', `/api/rolls/${roll.id}/exif/preview`)).map((p) => p.sidecar), ['R1.xmp', 'R2.xmp']);
  for (let i = 0; i < 2; i++) { const w = await ok('POST', `/api/rolls/${roll.id}/exif/write`); assert.equal(w.failed, 0, JSON.stringify(w.results)); }
  assert.deepEqual([sha(at('R1.nef')), sha(at('R2.nef'))], before);
  const t = tags(at('R1.xmp'));
  assert.equal(Number(t['XMP-crs:Exposure2012']), 0.5);
  assert.deepEqual([t['XMP-exif:FNumber'], t['XMP-exif:ExposureTime'], t['XMP-exif:ISO'], t['XMP-exifEX:LensModel'], t['XMP-exif:DateTimeOriginal'], t['XMP-dc:Description'], t['XMP-film:RollCode']],
    [5.6, 1 / 125, 400, 'Ultron, 35', '2026:12:02 11:05:09', 'Pier', roll.code]);
  assert.ok(Math.abs(t['XMP-exif:GPSLatitude'] + 37.8) < 1e-4 && Math.abs(t['XMP-exif:GPSLongitude'] - 144.9) < 1e-4, 'south stays south');
  assert.ok(fs.existsSync(at('R2.xmp')));
  const [scan] = (await detail(roll.id)).scans;
  assert.equal(JSON.parse((await ctx.app.inject(`/api/scans/${scan.id}/original-exif`)).body)['EXIF:Make'], 'NIKON');
});

test('sync leaves a finished roll alone when raw files sit beside it, and files a new JPEG with its raw', async () => {
  const done = await loadedRoll(), folder = 'raw/both', at = (n) => path.join(ctx.photos, folder, n);
  fs.mkdirSync(path.join(ctx.photos, folder), { recursive: true });
  for (const n of ['scan1.jpg', 'scan2.jpg']) fs.writeFileSync(at(n), await jpeg(80, 60, '#333'));
  await ok('POST', `/api/rolls/${done.id}/scans/commit`, { folder });
  for (const n of ['DSCF1.nef', 'DSCF2.nef']) await rawScan(at(n), { edge: 200 });
  await ok('POST', '/api/library/sync');
  assert.equal((await detail(done.id)).frames.length, 2);

  const raw = await loadedRoll(), dir = 'raw/only', inDir = (n) => path.join(ctx.photos, dir, n);
  for (const n of ['A1.nef', 'A2.nef', 'A3.nef']) await rawScan(inDir(n), { edge: 200 });
  await ok('POST', `/api/rolls/${raw.id}/scans/commit`, { folder: dir, offset: 1 });
  fs.writeFileSync(inDir('A3.jpg'), await jpeg(80, 60, '#333'));
  await ok('POST', '/api/library/sync');
  const d = await detail(raw.id);
  assert.equal(d.frames.length, 3);
  const frame4 = d.frames.find((f) => f.number === 4);
  assert.deepEqual(d.scans.filter((s) => s.frame_id === frame4.id).map((s) => [path.basename(s.path), s.kind]), [['A3.jpg', 'final'], ['A3.nef', 'raw_scan']]);
});

test('renaming takes the raw file and its sidecar along, and undo brings them back', async () => {
  const roll = await loadedRoll(), folder = 'raw/rename', dir = path.join(ctx.photos, folder);
  await rawScan(path.join(dir, 'P1.nef'), { edge: 200 });
  fs.writeFileSync(path.join(dir, 'P1.jpg'), await jpeg(80, 60, '#333'));
  fs.writeFileSync(path.join(dir, 'P1.xmp'), '<x/>');
  fs.writeFileSync(path.join(dir, 'P1.nef.xmp'), '<y/>');
  await ok('POST', `/api/rolls/${roll.id}/scans/commit`, { folder });
  const before = fs.readdirSync(dir).sort();
  await ok('POST', `/api/rolls/${roll.id}/rename`);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.jpg', '.nef', '.nef.xmp', '.xmp'].map((e) => `${roll.code}_01${e}`));
  await ok('POST', `/api/rolls/${roll.id}/rename/undo`);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
});
