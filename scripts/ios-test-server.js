// A desktop server with a little data, for the iPhone app's UI tests.
//   node scripts/ios-test-server.js serve <dir>   starts it and writes a pairing link to <dir>/pair-url
//   node scripts/ios-test-server.js check         fails unless the test's shots arrived
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { config } from '../server/src/config.js';

const [mode, dir] = process.argv.slice(2);
const base = 'http://127.0.0.1:47399';

if (mode === 'serve') {
  const { buildApp } = await import('../server/src/app.js');
  const app = await buildApp({ ...config, dataDir: path.join(dir, 'data'), syncPort: 47398 }, { logger: { level: 'warn' } });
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
  await call('PUT', '/api/phone', { enabled: true });
  fs.writeFileSync(path.join(dir, 'pair-url'), (await call('POST', '/api/phone/pair')).url);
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
