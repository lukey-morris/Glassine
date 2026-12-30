// A desktop server with a little data, for the iPhone app's UI tests.
//   node scripts/ios-test-server.js serve <dir>   starts it and writes a pairing link to <dir>/pair-url
//   node scripts/ios-test-server.js check         fails unless the test's shots arrived
//   node scripts/ios-test-server.js check-sheet   fails unless the iPad test's marks arrived
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { config } from '../server/src/config.js';

const [mode, dir] = process.argv.slice(2);
const base = 'http://127.0.0.1:47399';

if (mode === 'serve') {
  const { buildApp } = await import('../server/src/app.js');
  const app = await buildApp({ ...config, dataDir: path.join(dir, 'data'), syncPort: 47398 }, { logger: { level: 'warn' } });
  Object.defineProperty(app.phone.relay, 'asked', { get: () => [], set() {} }); // a test's website may be asked as often as it likes
  await app.listen({ port: 47399, host: '127.0.0.1' });
  const call = async (method, url, payload) => {
    const r = await app.inject({ method, url, payload });
    if (r.statusCode >= 400) throw new Error(`${url}: ${r.body}`);
    return r.json();
  };
  const lens = await call('POST', '/api/lenses', { name: 'Summicron 50mm f/2', focal_mm: 50, max_aperture: 2 });
  await call('POST', '/api/cameras', { name: 'Leica M4', format: '35mm', default_lens_id: lens.id });
  await call('POST', '/api/cameras', { name: 'Olympus XA', format: '35mm' });
  const hp5 = (await call('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  await call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 3, expires_on: '2028-06-30', storage: 'fridge' });
  // Rolls from earlier, for the stats, a lab name and a film that's running low.
  const portra = (await call('GET', '/api/stocks')).find((s) => s.name === 'Portra 400');
  const old = await call('POST', '/api/rolls/purchase', { stock_id: portra.id, format: '120', exposures: 12, qty: 5, unit_price_cents: 1800, storage: 'freezer', expires_on: new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10) });
  const year = new Date().getFullYear();
  for (const [i, r] of old.slice(0, 4).entries()) {
    await call('PATCH', `/api/rolls/${r.id}`, { status: 'scanned', loaded_on: i ? `${year}-0${i * 2}-10T10:00:00` : `${year - 1}-05-10T10:00:00`, lab: 'Hillvale', sent_on: `${year - 1}-12-01`, dev_cost_cents: 1500 });
    for (let n = 1; n <= 6 + i * 2; n++) await call('POST', `/api/rolls/${r.id}/frames`, { number: n, lens_id: lens.id });
  }
  // A roll with scans, for the iPad's contact sheets. The fourth is upright.
  const { default: sharp } = await import('sharp');
  const photos = path.join(dir, 'photos');
  fs.mkdirSync(path.join(photos, 'scans'), { recursive: true });
  for (let n = 1; n <= 8; n++) {
    const [w, h] = n === 4 ? [1200, 1800] : [1800, 1200];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl(${n * 40} 45% 70%)"/><stop offset="1" stop-color="hsl(${n * 40 + 60} 35% 25%)"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${w * 0.2}" r="${w * 0.07}" fill="#fff8e0"/><path d="M0 ${h * 0.8}L${w * 0.35} ${h * 0.45}L${w * 0.6} ${h * 0.75}L${w} ${h * 0.6}V${h}H0Z" fill="#1a1a1a" opacity=".8"/></svg>`;
    await sharp(Buffer.from(svg)).jpeg().toFile(path.join(photos, 'scans', `${n}.jpg`));
  }
  await call('PUT', '/api/settings', { photos_dir: photos });
  await call('POST', `/api/rolls/${old[1].id}/scans/commit`, { folder: 'scans' });
  await call('PUT', '/api/phone', { enabled: true });
  fs.writeFileSync(path.join(dir, 'pair-url'), (await call('POST', '/api/phone/pair')).url);
} else if (mode === 'check-sheet') {
  const get = async (url) => (await fetch(base + url)).json();
  const roll = (await Promise.all((await get('/api/rolls?status=scanned')).map((r) => get(`/api/rolls/${r.id}`)))).find((r) => r.scans.length);
  const marked = roll.frames.filter((f) => f.marks).map((f) => [f.number, JSON.parse(f.marks)]);
  console.log('Marks arrived:', marked.map(([n, m]) => `frame ${n}: ${m.map((x) => `${x.c} ${x.t}, ${x.p.length} points`).join('; ')}`));
  assert.ok(marked.length, 'a frame was marked');
  assert.ok(roll.frames.some((f) => f.flag === 1 && f.rating === 4), 'a pick with four stars');
} else {
  const get = async (url) => (await fetch(base + url)).json();
  const [found] = await get('/api/rolls?status=at_lab');
  assert.ok(found, 'the roll was loaded, finished and sent to the lab from the phone');
  const roll = await get(`/api/rolls/${found.id}`);
  assert.deepEqual(roll.frames.map((f) => f.number), [1, 2, 3]);
  assert.deepEqual(roll.frames.map((f) => f.aperture), [4, 4, 4]);
  assert.deepEqual(roll.frames.map((f) => f.assumed), ['lens_id', 'lens_id,aperture', 'lens_id,aperture']);
  assert.equal(roll.frames[2].notes, 'From the phone');
  assert.equal(roll.frames[0].lens_name, 'Summicron 50mm f/2');
  assert.equal(new Set(roll.frames.map((f) => f.client_id)).size, 3);
  assert.deepEqual(roll.frames[2].exposures?.map((e) => e.aperture), [4], 'the double exposure');
  assert.equal(roll.lab, 'Hillvale');
  assert.equal(roll.frames[0].lat, null, 'removed after the roll was finished');
  assert.ok(roll.frames[2].lat && roll.frames[2].lng && roll.frames[2].lat !== roll.frames[1].lat, 'moved on the map');
  const stock = (await get('/api/rolls?status=in_stock')).filter((r) => r.stock_id === roll.stock_id);
  assert.deepEqual(stock.map((r) => r.storage).sort(), ['freezer', 'fridge', 'fridge'], 'one roll moved and one bought');
  const xa = (await get('/api/cameras')).find((c) => c.name === 'Olympus XA');
  assert.deepEqual([xa.archived, xa.serial], [1, 'A123']);
  assert.equal((await get('/api/rolls?status=loaded')).length, 0, 'the roll taken out of it is back in stock');
  // Logged before the phone was paired.
  const alone = (await get('/api/rolls?status=scanned')).find((r) => r.camera_name === 'Mamiya 7');
  const first = await get(`/api/rolls/${alone?.id}`);
  assert.deepEqual([first.camera_name, first.stock_name, first.format, first.lab], ['Mamiya 7', 'Gold 200', '120', 'home']);
  assert.deepEqual(first.frames.map((f) => [f.number, f.shutter]), [[1, null], [2, null], [3, '1']], 'the last one timed as a long exposure');
  console.log('Shots arrived:', roll.frames.map((f) => [f.number, f.taken_at, f.lat, f.lng]));
}
