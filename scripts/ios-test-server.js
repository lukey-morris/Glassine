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
  const hp5 = (await call('GET', '/api/stocks')).find((s) => s.name === 'HP5 Plus');
  await call('POST', '/api/rolls/purchase', { stock_id: hp5.id, format: '35mm', exposures: 36, qty: 3, expires_on: '2028-06-30' });
  await call('PUT', '/api/phone', { enabled: true });
  fs.writeFileSync(path.join(dir, 'pair-url'), (await call('POST', '/api/phone/pair')).url);
} else {
  const get = async (url) => (await fetch(base + url)).json();
  const [found] = await get('/api/rolls?status=loaded');
  assert.ok(found, 'the roll was loaded from the phone');
  const roll = await get(`/api/rolls/${found.id}`);
  assert.deepEqual(roll.frames.map((f) => f.number), [1, 2, 3]);
  assert.deepEqual(roll.frames.map((f) => f.aperture), [4, 4, 4]);
  assert.deepEqual(roll.frames.map((f) => f.assumed), ['lens_id', 'lens_id,aperture', 'lens_id,aperture']);
  assert.equal(roll.frames[2].notes, 'From the phone');
  assert.equal(roll.frames[0].lens_name, 'Summicron 50mm f/2');
  assert.equal(new Set(roll.frames.map((f) => f.client_id)).size, 3);
  console.log('Shots arrived:', roll.frames.map((f) => [f.number, f.taken_at, f.lat, f.lng]));
}
