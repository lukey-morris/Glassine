import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeApp, fujiScan, readTags } from './helpers.js';

let ctx, stock, camera, lens;
before(async () => {
  ctx = await makeApp();
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  stock = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name === 'Portra 400');
  lens = (await ctx.call('POST', '/api/lenses', { name: 'Zuiko 35mm f/2.8', focal_mm: 35 })).body;
  camera = (await ctx.call('POST', '/api/cameras', { name: 'Olympus OM-1', make: 'OLYMPUS', model: 'OM-1', format: '35mm' })).body;
});
after(async () => { await ctx.app.close(); });

test('library tree counts images per folder and lists folders not linked to a roll', async () => {
  for (const n of [1, 2]) await fujiScan(path.join(ctx.photos, '2025', 'summer', `IMG_${n}.jpg`));
  fs.writeFileSync(path.join(ctx.photos, '2025', 'summer', 'notes.txt'), 'not an image');
  fs.mkdirSync(path.join(ctx.photos, '.hidden'));
  const lib = (await ctx.call('GET', '/api/library')).body;
  assert.equal(lib.tree.total, 2);
  assert.equal(lib.tree.dirs.length, 1, 'hidden folders are skipped');
  assert.equal(lib.tree.dirs[0].dirs[0].path, '2025/summer');
  assert.deepEqual(lib.unlinked, [{ path: '2025/summer', images: 2 }]);

  const folder = (await ctx.call('GET', '/api/library/folder?path=2025/summer')).body;
  assert.deepEqual(folder.images.map((i) => i.name), ['IMG_1.jpg', 'IMG_2.jpg']);
  assert.equal(folder.images[0].scan, null);
  assert.equal((await ctx.call('GET', '/api/library/folder?path=../etc')).status, 400);
});

test('a folder already in the library can be filed under a new roll in place', async () => {
  const r = await ctx.call('POST', '/api/library/import', {
    in_place: '2025/summer',
    new_roll: { stock_id: stock.id, format: '35mm', camera_id: camera.id, loaded_on: '2025-07-01' },
    lab: 'Hillvale', scanned_by: 'Hillvale',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.roll.status, 'scanned');
  assert.equal(r.body.roll.code, '2025-001');
  assert.equal(r.body.roll.lab, 'Hillvale');
  assert.equal(r.body.saved, 2);
  assert.equal(r.body.copied, 0);
  assert.ok(fs.existsSync(path.join(ctx.photos, '2025', 'summer', 'IMG_1.jpg')), 'files stay where they are');
  const lib = (await ctx.call('GET', '/api/library')).body;
  assert.deepEqual(lib.unlinked, []);
  assert.equal(lib.rolls['2025/summer'].code, '2025-001');
});

test('sync picks up new scans in a roll folder, matched by position, and reports missing files', async () => {
  const roll = (await ctx.call('GET', '/api/rolls?status=scanned')).body[0];
  await fujiScan(path.join(ctx.photos, '2025', 'summer', 'IMG_3.jpg'));
  fs.rmSync(path.join(ctx.photos, '2025', 'summer', 'IMG_1.jpg'));
  const s = (await ctx.call('POST', '/api/library/sync')).body;
  assert.deepEqual(s.added.map((a) => [a.code, a.count]), [['2025-001', 1]]);
  assert.deepEqual(s.missing.map((m) => m.path), ['2025/summer/IMG_1.jpg']);
  const detail = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  const byPath = Object.fromEntries(detail.scans.map((sc) => [sc.path, detail.frames.find((f) => f.id === sc.frame_id)?.number]));
  assert.equal(byPath['2025/summer/IMG_3.jpg'], 3);

  const folder = (await ctx.call('GET', '/api/library/folder?path=2025/summer')).body;
  assert.equal(folder.missing.length, 1);
  const f = await ctx.call('POST', '/api/library/forget-missing', { scan_ids: [folder.missing[0].id, folder.images[0].scan.id] });
  assert.equal(f.body.removed, 1, 'only rows whose file is gone are removed');
  assert.equal((await ctx.call('POST', '/api/library/sync')).body.missing.length, 0);
});

test('import copies a lab folder into the photos folder and files it under an existing roll', async () => {
  const roll = (await ctx.call('POST', '/api/rolls/purchase', { stock_id: stock.id, format: '35mm', qty: 1 })).body[0];
  await ctx.call('POST', `/api/rolls/${roll.id}/load`, { camera_id: camera.id, date: '2026-03-01T10:00:00' });
  await ctx.call('POST', `/api/rolls/${roll.id}/status`, { to: 'exposed' });
  await ctx.call('POST', `/api/rolls/${roll.id}/status`, { to: 'at_lab', lab: 'Hillvale' });

  // What a lab sends: JPEG and TIFF subfolders.
  const dl = path.join(ctx.tmp, 'Downloads', 'Order 4411');
  for (const n of [1, 2, 3]) await fujiScan(path.join(dl, 'JPEG', `0000${n}.jpg`));
  await fujiScan(path.join(dl, 'TIFF', '00001.jpg'));
  const prev = (await ctx.call('POST', '/api/library/import/preview', { source: dl })).body;
  assert.equal(prev.kind, 'folder');
  assert.deepEqual(prev.folders.map((f) => [f.folder, f.count]), [['JPEG', 3], ['TIFF', 1]]);

  assert.equal((await ctx.call('POST', '/api/library/import', { source: ctx.photos + '/2025', roll_id: roll.id })).status, 400,
    'a folder inside the library is linked in place, not copied');

  const r = await ctx.call('POST', '/api/library/import', { source: dl, folder: 'JPEG', roll_id: roll.id, scanned_by: 'Hillvale' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.folder, '2026/2026-001_Portra400');
  assert.equal(r.body.copied, 3);
  assert.equal(r.body.roll.status, 'scanned');
  assert.equal(r.body.roll.scanned_by, 'Hillvale');
  assert.equal(r.body.frames_created, 3);
  assert.ok(fs.existsSync(path.join(dl, 'JPEG', '00001.jpg')), 'the source is left alone');
  assert.ok(fs.existsSync(path.join(ctx.photos, '2026', '2026-001_Portra400', '00003.jpg')));
});

test('import reads a .zip, never overwrites, and undoes a new roll if it fails', async () => {
  const dir = path.join(ctx.tmp, 'zipsrc');
  for (const n of [1, 2]) await fujiScan(path.join(dir, 'scans', `F${n}.jpg`));
  const zip = path.join(ctx.tmp, 'Downloads', 'WeTransfer.zip');
  execFileSync('python3', ['-c', `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1],'w')
z.write(sys.argv[2]+'/scans/F1.jpg','scans/F1.jpg'); z.write(sys.argv[2]+'/scans/F2.jpg','scans/F2.jpg')
z.writestr('__MACOSX/scans/._F1.jpg','x'); z.writestr('scans/readme.txt','x'); z.close()`, zip, dir]);
  const prev = (await ctx.call('POST', '/api/library/import/preview', { source: zip })).body;
  assert.equal(prev.kind, 'zip');
  assert.deepEqual(prev.folders.map((f) => [f.folder, f.count]), [['scans', 2]]);

  const rollsBefore = (await ctx.call('GET', '/api/rolls')).body.length;
  // The destination for the next 2026 roll already exists with a clashing file: import picks a -2 folder.
  fs.mkdirSync(path.join(ctx.photos, '2026', '2026-002_Ektar100'), { recursive: true });
  const ektar = (await ctx.call('GET', '/api/stocks')).body.find((s) => s.name === 'Ektar 100');
  const r = await ctx.call('POST', '/api/library/import', {
    source: zip, new_roll: { stock_id: ektar.id, format: '35mm', loaded_on: '2026-05-01', lens_id: lens.id, location: 'Lorne' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.folder, '2026/2026-002_Ektar100-2');
  assert.equal(r.body.copied, 2);
  assert.equal((await ctx.call('GET', '/api/rolls')).body.length, rollsBefore + 1);

  const bad = await ctx.call('POST', '/api/library/import', { source: zip, folder: 'nope', new_roll: { stock_id: ektar.id, format: '35mm' } });
  assert.equal(bad.status, 400);
  assert.equal((await ctx.call('GET', '/api/rolls')).body.length, rollsBefore + 1, 'no roll left behind');
});

test('roll lens, location and scanned-by are editable and written to the files', async () => {
  const roll = (await ctx.call('GET', '/api/rolls')).body.find((r) => r.code === '2026-001');
  const p = await ctx.call('PATCH', `/api/rolls/${roll.id}`, { lens_id: lens.id, location: 'Melbourne', scanned_by: 'Me', lab: 'Hillvale' });
  assert.equal(p.status, 200);
  assert.equal(p.body.lens_name, 'Zuiko 35mm f/2.8');
  const detail = (await ctx.call('GET', `/api/rolls/${roll.id}`)).body;
  // Frame 2 has its own location.
  await ctx.call('PATCH', `/api/frames/${detail.frames.find((f) => f.number === 2).id}`, { location: 'St Kilda pier' });
  const w = (await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`)).body;
  assert.equal(w.failed, 0, JSON.stringify(w.results));
  const t1 = readTags(path.join(ctx.photos, '2026', '2026-001_Portra400', '00001.jpg'));
  assert.equal(t1['IFD0:Make'], 'OLYMPUS');
  assert.equal(t1['ExifIFD:LensModel'], 'Zuiko 35mm f/2.8', 'roll lens used when the frame has none');
  assert.equal(t1['XMP-iptcCore:Location'], 'Melbourne');
  assert.equal(t1['XMP-film:ScannedBy'], 'Me');
  assert.equal(t1['XMP-film:Lab'], 'Hillvale');
  const t2 = readTags(path.join(ctx.photos, '2026', '2026-001_Portra400', '00002.jpg'));
  assert.equal(t2['XMP-iptcCore:Location'], 'St Kilda pier');
});
