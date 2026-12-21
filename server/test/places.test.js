import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { makeApp, fujiScan, readTags } from './helpers.js';

const MANILA = { lat: 14.6042, lng: 120.9822 };
let ctx, roll, map, asked = [];
const get = async (u) => (await ctx.call('GET', u)).body;
const frame = async (n) => (await get(`/api/rolls/${roll.id}`)).frames.find((f) => f.number === n);

before(async () => {
  map = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push({ q: url.searchParams.get('q'), agent: req.headers['user-agent'], referer: req.headers.referer });
    if (url.searchParams.get('q') === 'broken') { res.statusCode = 500; res.end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{ name: 'Quiapo Church', lat: '14.5988', lon: '120.9837', display_name: 'x', address: { road: 'Quezon Boulevard', city: 'Manila', region: 'Metro Manila', country: 'Philippines' } }]));
  });
  await new Promise((f) => map.listen(0, '127.0.0.1', f));
  ctx = await makeApp();
  ctx.config.placeSearchUrl = `http://127.0.0.1:${map.address().port}/search`;
  await ctx.call('PUT', '/api/settings', { photos_dir: ctx.photos });
  const stock = (await get('/api/stocks'))[0];
  for (const n of [1, 2, 3]) await fujiScan(path.join(ctx.photos, 'a', `D${n}.jpg`));
  roll = (await ctx.call('POST', '/api/library/import', { in_place: 'a', new_roll: { stock_id: stock.id, format: '35mm', location: 'Manila, Philippines', ...MANILA } })).body.roll;
});
after(async () => { await ctx.app.close(); map.close(); });

test('suggests towns and suburbs as you type, forgiving spelling', async () => {
  const first = async (q) => (await get(`/api/places?q=${encodeURIComponent(q)}`))[0]?.label;
  assert.match(await first('melb'), /^Melbourne, Victoria/);
  assert.match(await first('Manilla, Phil'), /^Manila, .*Philippines$/);
  assert.match(await first('byron b'), /^Byron Bay/);
  assert.match(await first('paris, texas'), /^Paris, Texas/);
  assert.equal(asked.length, 0, 'typing sends nothing out');
  const used = (await get('/api/places?q=manila'))[0];
  assert.deepEqual([used.label, used.used, used.lat], ['Manila, Philippines', true, MANILA.lat]);
});

test('the whole-map search is asked once per place and names the app', async () => {
  const [p] = await get('/api/places/map?q=Quiapo%20Church');
  assert.deepEqual(p, { label: 'Quiapo Church, Manila, Philippines', lat: 14.5988, lng: 120.9837 });
  await get('/api/places/map?q=quiapo%20church');
  assert.equal(asked.length, 1);
  assert.match(asked[0].agent, /^Glassine\//);
  assert.equal((await ctx.call('GET', '/api/places/map?q=broken')).status, 502);
});

test("frames use the roll's point until they have their own place", async () => {
  assert.equal((await get('/api/map')).frames.length, 3);
  const f2 = await frame(2);
  await ctx.call('PATCH', `/api/frames/${f2.id}`, { location: 'Quiapo Church', place: { lat: 14.5988, lng: 120.9837 } });
  assert.deepEqual([(await frame(2)).lat, (await frame(2)).place_point], [14.5988, 1]);
  const f3 = await frame(3);
  await ctx.call('PATCH', `/api/frames/${f3.id}`, { location: 'Somewhere else' });
  assert.deepEqual((await get('/api/map')).places.map((p) => p.place), ['Somewhere else']);

  assert.equal((await ctx.call('POST', `/api/rolls/${roll.id}/exif/write`)).body.ok, 3);
  const gps = (n) => readTags(path.join(ctx.photos, 'a', `D${n}.jpg`))['Composite:GPSPosition'];
  assert.match(gps(1), /14 deg 36' 15/);
  assert.match(gps(2), /14 deg 35' 55/);
  assert.equal(gps(3), undefined);
});

test('a new place replaces the old place\'s point, but never a GPS point', async () => {
  const f2 = await frame(2);
  await ctx.call('PATCH', `/api/frames/${f2.id}`, { location: 'A back street' });
  assert.equal((await frame(2)).lat, null);
  const f1 = await frame(1);
  await ctx.call('PATCH', `/api/frames/${f1.id}`, { lat: 1.5, lng: 2.5 });
  await ctx.call('POST', '/api/frames/bulk', { frame_ids: [f1.id, f2.id], set: { location: 'Manila' }, place: MANILA });
  assert.deepEqual([(await frame(1)).lat, (await frame(1)).location], [1.5, 'Manila']);
  assert.equal((await frame(2)).lat, MANILA.lat);
  await ctx.call('PATCH', `/api/rolls/${roll.id}`, { location: 'Typed by hand' });
  assert.equal((await get(`/api/rolls/${roll.id}`)).lat, null);
});
