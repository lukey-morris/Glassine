import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeApp, fujiScan, readTags } from './helpers.js';

let ctx;
before(async () => { ctx = await makeApp(); });
after(async () => { await ctx.app.close(); });

test('photos folder must be chosen before browsing, and must exist', async () => {
  assert.equal((await ctx.call('GET', '/api/fs')).status, 409);
  assert.equal((await ctx.call('PUT', '/api/settings', { photos_dir: 'relative/path' })).status, 400);
  assert.equal((await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos + '/missing' })).status, 400);
  const r = await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  assert.equal(r.status, 200);
  const s = (await ctx.call('GET', '/api/settings')).body;
  assert.equal(s.photos_dir, ctx.photos);
  assert.equal(s.photos_dir_exists, true);
  assert.equal((await ctx.call('GET', '/api/fs')).status, 200);
});

test('seeds ~30 film stocks', async () => {
  const { body } = await ctx.call('GET', '/api/stocks');
  assert.ok(body.length >= 30);
  assert.ok(body.find((s) => s.name === 'Portra 400' && s.process === 'C-41'));
});

test('buying 5 rolls creates 5 in_stock rolls with the same expiry', async () => {
  const stocks = (await ctx.call('GET', '/api/stocks')).body;
  const hp5 = stocks.find((s) => s.name === 'HP5 Plus');
  const { status, body } = await ctx.call('POST', '/api/rolls/purchase', {
    stock_id: hp5.id, format: '35mm', exposures: 36, qty: 5, expires_on: '2028-03-01', unit_price_cents: 899, supplier: 'AG',
  });
  assert.equal(status, 201);
  assert.equal(body.length, 5);
  assert.ok(body.every((r) => r.status === 'in_stock' && r.expires_on === '2028-03-01'));
  const inv = (await ctx.call('GET', '/api/inventory')).body;
  assert.equal(inv.groups.find((g) => g.stock_id === hp5.id).count, 5);
});

test('loading an expired roll suggests a lower shot ISO and assigns a roll code', async () => {
  const stocks = (await ctx.call('GET', '/api/stocks')).body;
  const p400 = stocks.find((s) => s.name === 'Portra 400');
  const [roll] = (await ctx.call('POST', '/api/rolls/purchase', {
    stock_id: p400.id, format: '35mm', exposures: 36, qty: 1, expires_on: '2006-01-01',
  })).body;
  const cam = (await ctx.call('POST', '/api/cameras', { name: 'Nikon FM2', make: 'Nikon', model: 'FM2', format: '35mm' })).body;
  const check = (await ctx.call('GET', `/api/rolls/${roll.id}/load-check`)).body;
  assert.ok(check.expired.years_past > 19);
  assert.equal(check.suggested_iso, 100); // ~2 stops for ~2 decades
  const loadable = (await ctx.call('GET', `/api/cameras/${cam.id}/loadable`)).body;
  assert.equal(loadable[0].id, roll.id, 'oldest expiry first');
  const loaded = (await ctx.call('POST', `/api/rolls/${roll.id}/load`, { camera_id: cam.id, shot_iso: check.suggested_iso, date: '2026-12-02T10:00:00' })).body;
  assert.equal(loaded.status, 'loaded');
  assert.equal(loaded.code, '2026-001');
  assert.equal(loaded.shot_iso, 100);
  const view = (await ctx.call('GET', '/api/cameras/loaded')).body;
  assert.equal(view.find((c) => c.id === cam.id).roll.id, roll.id);
  // Second load into same camera is refused
  const [r2] = (await ctx.call('POST', '/api/rolls/purchase', { stock_id: p400.id, format: '35mm', qty: 1 })).body;
  assert.equal((await ctx.call('POST', `/api/rolls/${r2.id}/load`, { camera_id: cam.id })).status, 409);
});

test('offline frame sync is idempotent (no duplicates on replay)', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=loaded')).body[0];
  const payload = { client_id: 'c-123', number: 1, aperture: 5.6, shutter: '1/125', taken_at: '2026-12-02T11:00:00', lat: 51.5, lng: -0.12, notes: 'Bridge at dusk' };
  const a = await ctx.call('POST', `/api/rolls/${roll.id}/frames`, payload);
  const b = await ctx.call('POST', `/api/rolls/${roll.id}/frames`, payload);
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(a.body.id, b.body.id);
  const n = (await ctx.call('POST', `/api/rolls/${roll.id}/frames`, { client_id: 'c-124', aperture: 8, shutter: 'B' })).body;
  assert.equal(n.number, 2);
  const detail = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  assert.equal(detail.frames.length, 2);
});

test('lifecycle steps write events', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=loaded')).body[0];
  for (const to of ['exposed', 'at_lab', 'developed']) {
    const r = await ctx.call('POST', `/api/rolls/${roll.id}/status`, { to, lab: to === 'at_lab' ? 'Analogue Wonderland' : undefined });
    assert.equal(r.body.status, to);
  }
  const d = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  assert.deepEqual(d.events.map((e) => e.to_status), ['in_stock', 'loaded', 'exposed', 'at_lab', 'developed']);
  assert.equal(d.lab, 'Analogue Wonderland');
});

test('path traversal is rejected on every file endpoint', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=developed')).body[0];
  for (const [m, u, p] of [
    ['GET', '/api/fs?path=../'],
    ['GET', '/api/fs?path=film/../../etc'],
    ['GET', '/api/fs/preview?path=../../etc/passwd.jpg'],
    ['POST', `/api/rolls/${roll.id}/scans/preview`, { folder: '../' }],
    ['POST', `/api/rolls/${roll.id}/scans/commit`, { folder: 'a/../../b' }],
  ]) {
    const r = await ctx.call(m, u, p);
    assert.equal(r.status, 400, `${m} ${u} → ${r.status}`);
  }
});

test('scan ingest matches files to frames with offset, then EXIF write-back overwrites Fuji data', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=developed')).body[0];
  const lens = (await ctx.call('POST', '/api/lenses', { name: 'Nikkor 50mm f/1.8 AI-S', focal_mm: 50, max_aperture: 1.8 })).body;
  await ctx.call('PATCH', `/api/frames/${(await ctx.call('GET', `/api/rolls/${roll.id}`)).body.frames[0].id}`, { lens_id: lens.id });
  const folder = 'film/2026/2026-001_Portra400';
  // file 1 is a blank leader frame → offset -1
  for (const n of [1, 2, 3, 10]) await fujiScan(path.join(ctx.photos, folder, `DSCF${n}.jpg`));

  const prev = (await ctx.call('POST', `/api/rolls/${roll.id}/scans/preview`, { folder, offset: -1 })).body;
  assert.deepEqual(prev.mapping.map((m) => m.file), ['DSCF1.jpg', 'DSCF2.jpg', 'DSCF3.jpg', 'DSCF10.jpg'], 'natural order');
  assert.deepEqual(prev.mapping.map((m) => m.frame_number), [null, 1, 2, 3]);
  assert.equal(prev.will_create_frames, 1);

  const commit = (await ctx.call('POST', `/api/rolls/${roll.id}/scans/commit`, { folder, offset: -1, overrides: { 'DSCF10.jpg': 4 }, mark_scanned: true })).body;
  assert.equal(commit.saved, 3);
  assert.equal(commit.frames_created, 1);

  const preview = (await ctx.call('POST', `/api/rolls/${roll.id}/exif/preview`)).body;
  assert.equal(preview.length, 3);
  assert.ok(preview[0].set.find((t) => t.tag === 'EXIF:Make' && t.value === 'Nikon'));

  const write = (await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`)).body;
  assert.equal(write.failed, 0, JSON.stringify(write.results));

  const t = readTags(path.join(ctx.photos, folder, 'DSCF2.jpg'));
  assert.equal(t['IFD0:Make'], 'Nikon');
  assert.equal(t['IFD0:Model'], 'FM2');
  assert.equal(t['ExifIFD:LensModel'], 'Nikkor 50mm f/1.8 AI-S');
  assert.equal(t['ExifIFD:FNumber'], 5.6);
  assert.equal(t['ExifIFD:ExposureTime'], '1/125');
  assert.equal(t['ExifIFD:ISO'], 100);
  assert.equal(t['ExifIFD:DateTimeOriginal'], '2026:12:02 11:00:00');
  assert.equal(t['ExifIFD:LensMake'], undefined, "the scanning camera's, not the film camera's");
  assert.equal(t['ExifIFD:SerialNumber'], undefined);
  assert.equal(t['ExifIFD:LensSerialNumber'], undefined);
  assert.equal(t['ExifIFD:FocalLengthIn35mmFormat'], '50 mm');
  assert.equal(t['ExifIFD:Flash'], undefined);
  assert.ok(String(t['GPS:GPSLatitude']).startsWith('51 deg 30'));
  assert.equal(t['GPS:GPSLongitudeRef'], 'West');
  assert.equal(t['XMP-dc:Description'], 'Bridge at dusk');
  assert.ok(t['XMP-dc:Subject'].includes('film:Kodak Portra 400'));
  assert.ok(t['XMP-dc:Subject'].includes('roll:2026-001'));
  assert.ok(t['IPTC:Keywords'].includes('lab:Analogue Wonderland'));
  assert.equal(t['XMP-film:Stock'], 'Kodak Portra 400');
  assert.equal(t['XMP-film:RollCode'], '2026-001');
  assert.equal(String(t['XMP-film:ShotISO']), '100');
  assert.ok(String(t['XMP-film:Expired']).startsWith('yes'));

  // Second frame was shot on B: exposure time cleared, not left as the Fuji 1/60.
  const t3 = readTags(path.join(ctx.photos, folder, 'DSCF3.jpg'));
  assert.equal(t3['ExifIFD:ExposureTime'], undefined);
  assert.equal(t3['ExifIFD:FNumber'], 8);

  // Original Fuji EXIF preserved in the DB, and never overwritten by a second write.
  const scanId = preview.find((p) => p.path.endsWith('DSCF2.jpg')).scan_id;
  const orig = (await ctx.call('GET', `/api/scans/${scanId}/original-exif`)).body;
  assert.equal(orig['EXIF:Make'], 'FUJIFILM');
  assert.equal(orig['EXIF:Model'], 'X-A3');
  await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`);
  const orig2 = (await ctx.call('GET', `/api/scans/${scanId}/original-exif`)).body;
  assert.equal(orig2['EXIF:Model'], 'X-A3');

  // Thumbnail
  const res = await ctx.app.inject({ method: 'GET', url: `/api/files/${scanId}/preview` });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'image/jpeg');
});

test('notes with newlines and special characters survive the argfile', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=scanned')).body[0];
  const d = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  await ctx.call('PATCH', `/api/frames/${d.frames[0].id}`, { notes: 'Line one\nLine <two> & "three" -Make=Evil' });
  const w = (await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`)).body;
  assert.equal(w.failed, 0, JSON.stringify(w.results));
  const t = readTags(path.join(ctx.photos, 'film/2026/2026-001_Portra400/DSCF2.jpg'));
  assert.equal(t['XMP-dc:Description'], 'Line one\nLine <two> & "three" -Make=Evil');
  assert.equal(t['IFD0:Make'], 'Nikon');
});

test('search finds frame notes and dev notes', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=scanned')).body[0];
  await ctx.call('PATCH', `/api/rolls/${roll.id}`, { dev_notes: 'Rodinal 1+50 11min' });
  const r = (await ctx.call('GET', '/api/search?q=rodinal')).body;
  assert.equal(r.rolls.length, 1);
  const f = (await ctx.call('GET', '/api/search?q=Line one')).body;
  assert.equal(f.frames.length, 1);
});

test('gear in use cannot be deleted; unused gear can', async () => {
  const cams = (await ctx.call('GET', '/api/cameras')).body;
  const used = cams.find((c) => c.name === 'Nikon FM2');
  const r = await ctx.call('DELETE', `/api/cameras/${used.id}`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /roll/);
  const spare = (await ctx.call('POST', '/api/cameras', { name: 'Spare body', format: '120' })).body;
  assert.equal((await ctx.call('DELETE', `/api/cameras/${spare.id}`)).status, 204);
});

test('camera Make/Model fall back to the split display name', async () => {
  const { buildTags } = await import('../src/tags.js');
  const tags = buildTags({ roll: { format: '35mm' }, camera: { name: 'Leica M4' } });
  const v = (t) => tags.find((x) => x.tag === t).value;
  assert.equal(v('EXIF:Make'), 'Leica');
  assert.equal(v('EXIF:Model'), 'M4');
});
