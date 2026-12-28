// A desktop server with a made-up library, for screenshots of the app.
//   npm run build:web && node scripts/demo-library.js <empty dir>
// Serves the app at http://127.0.0.1:47399 until stopped. Nothing here touches your own library.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../server/src/config.js';
import { buildApp } from '../server/src/app.js';

const dir = path.resolve(process.argv[2] || 'demo');
if (fs.existsSync(path.join(dir, 'data'))) throw new Error(`${dir} already has a library; give an empty folder`);
const photos = path.join(dir, 'Film');
const app = await buildApp({ ...config, dataDir: path.join(dir, 'data'), syncPort: 47398 }, { logger: { level: 'warn' } });
const call = async (method, url, payload) => {
  const r = await app.inject({ method, url, payload });
  if (r.statusCode >= 400) throw new Error(`${method} ${url}: ${r.body}`);
  return r.body ? r.json() : null;
};

// Made-up scans: hills, a few buildings and a soft vignette, in colour or black and white.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
async function scan(file, { bw = false, square = false, hue = 30, warm = false } = {}) {
  const [w, h] = square ? [1400, 1400] : [1800, 1200];
  const g = (l, s = 30) => (bw ? `hsl(0 0% ${l}%)` : `hsl(${hue} ${s}% ${l}%)`);
  const sky = warm ? ['hsl(28 70% 62%)', 'hsl(14 55% 45%)'] : [g(78, 18), g(58, 22)];
  const hill = (y, l) => {
    let d = `M0 ${y}`;
    for (let x = 0; x <= w; x += w / 6) d += ` Q${x + w / 12} ${y - 40 - rnd() * 90} ${x + w / 6} ${y - rnd() * 60}`;
    return `<path d="${d} V${h} H0Z" fill="${g(l, 25)}"/>`;
  };
  let towers = '';
  for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++) {
    const tw = 50 + rnd() * 80, th = 150 + rnd() * 380, x = rnd() * (w - tw);
    towers += `<rect x="${x}" y="${h * 0.72 - th}" width="${tw}" height="${th}" fill="${g(22 + rnd() * 12, 15)}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
    <radialGradient id="v" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#s)"/>${hill(h * 0.62, 48)}${towers}${hill(h * 0.74, 34)}${hill(h * 0.86, 18)}
    <rect width="100%" height="100%" fill="url(#v)"/></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toFile(file);
}

const year = 2026;
const day = (m, d, t = '10:00:00') => `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${t}`;
const stocks = await call('GET', '/api/stocks');
const stock = (name) => stocks.find((s) => s.name === name)?.id ?? (() => { throw new Error(`no film ${name}`); })();

const summicron = await call('POST', '/api/lenses', { name: 'Summicron 50mm f/2', focal_mm: 50, max_aperture: 2 });
const elmarit = await call('POST', '/api/lenses', { name: 'Elmarit 28mm f/2.8', focal_mm: 28, max_aperture: 2.8 });
const nikkor = await call('POST', '/api/lenses', { name: 'Nikkor 50mm f/1.4', focal_mm: 50, max_aperture: 1.4 });
const planar = await call('POST', '/api/lenses', { name: 'Planar 80mm f/2.8', focal_mm: 80, max_aperture: 2.8 });
const cam = {
  hassy: await call('POST', '/api/cameras', { name: 'Hasselblad 500C/M', make: 'Hasselblad', model: '500C/M', format: '120', default_lens_id: planar.id }),
  leica: await call('POST', '/api/cameras', { name: 'Leica M4', make: 'Leica', model: 'M4', format: '35mm', default_lens_id: summicron.id }),
  fm2: await call('POST', '/api/cameras', { name: 'Nikon FM2', make: 'Nikon', model: 'FM2', format: '35mm', default_lens_id: nikkor.id }),
  rc: await call('POST', '/api/cameras', { name: 'Olympus 35 RC', make: 'Olympus', model: '35 RC', format: '35mm' }),
};

const buy = (name, format, qty, extra = {}) => call('POST', '/api/rolls/purchase', {
  stock_id: stock(name), format, exposures: format === '120' ? 12 : 36, qty, purchased_on: `${year}-03-02`,
  supplier: 'Film Photography Shop', storage: 'fridge', expires_on: '2028-06-30', ...extra,
});
const shots = [[8, '1/500'], [8, '1/60'], [2.8, '1/250'], [4, '1/60'], [4, '1/60'], [2.8, '1/250'], [5.6, '1/125'], [11, '1/250'], [4, '1/125'], [2, '1/30'], [5.6, '1/500'], [8, '1/250']];
async function roll(name, format, camera, lens, { frames, loaded, status, lab, scans, scanOpts, location, price = 1500, dev = 2300, notes = {} }) {
  const [r] = await buy(name, format, 1, { price_cents: price });
  await call('POST', `/api/rolls/${r.id}/load`, { camera_id: camera.id, date: loaded });
  for (let n = 1; n <= frames; n++) {
    const [a, s] = shots[(n - 1) % shots.length];
    const t = new Date(new Date(loaded).getTime() + n * 26 * 3600e3 + n * 7 * 60e3).toISOString().slice(0, 19);
    await call('POST', `/api/rolls/${r.id}/frames`, { number: n, lens_id: (n % 5 === 0 && lens === summicron ? elmarit : lens).id, aperture: a, shutter: s, taken_at: t, location, notes: notes[n] });
  }
  if (!status) return r;
  const done = day(12, 21);
  await call('PATCH', `/api/rolls/${r.id}`, { status, finished_on: done.slice(0, 10), lab, sent_on: lab ? done.slice(0, 10) : null, returned_on: status === 'at_lab' ? null : done.slice(0, 10), dev_cost_cents: dev, location });
  if (scans) {
    const rel = (await call('GET', `/api/rolls/${r.id}`)).code + '_' + name.replace(/\W/g, '');
    const abs = path.join(photos, String(year), rel);
    fs.mkdirSync(abs, { recursive: true });
    for (let n = 1; n <= scans; n++) await scan(path.join(abs, `DSCF${4100 + n}.JPG`), { ...scanOpts, hue: scanOpts?.hue ?? [30, 140, 100, 25, 130, 40][n % 6], warm: !scanOpts?.bw && n === 12 });
    await call('POST', `/api/rolls/${r.id}/scans/commit`, { folder: path.join(String(year), rel) });
  }
  return r;
}

fs.mkdirSync(photos, { recursive: true });
await call('PUT', '/api/settings', { photos_dir: photos });

// Last year, for the stats.
for (const [m, name] of [[3, 'Portra 400'], [6, 'HP5 Plus'], [9, 'Gold 200'], [11, 'Tri-X 400']]) {
  const [r] = await buy(name, '35mm', 1, { price_cents: 1400, purchased_on: `${year - 1}-0${Math.min(m, 9)}-01` });
  await call('POST', `/api/rolls/${r.id}/load`, { camera_id: cam.fm2.id, date: `${year - 1}-${String(m).padStart(2, '0')}-05T10:00:00` });
  await call('PATCH', `/api/rolls/${r.id}`, { status: 'scanned', lab: 'Hillvale', dev_cost_cents: 2100 });
  for (let n = 1; n <= 24 + m; n++) await call('POST', `/api/rolls/${r.id}/frames`, { number: n, lens_id: nikkor.id, aperture: 8, shutter: '1/125' });
}

// This year: scanned rolls with their scans, then rolls on their way, then what's loaded now.
await roll('Portra 400', '35mm', cam.fm2, nikkor, { frames: 36, loaded: day(2, 14), status: 'scanned', lab: 'Hillvale', scans: 24, location: 'Melbourne', price: 3800, dev: 1900, notes: { 5: 'Light through the window', 9: 'Tram stop, Brunswick St' } });
const hp5 = await roll('HP5 Plus', '35mm', cam.leica, summicron, { frames: 20, loaded: day(4, 1), status: 'scanned', lab: 'home', scans: 20, scanOpts: { bw: true }, location: 'Fitzroy', notes: { 3: 'Rose St market', 11: 'Window light, Brunswick St' } });
await roll('Portra 160', '120', cam.hassy, planar, { frames: 12, loaded: day(6, 3), status: 'scanned', lab: 'Hillvale', scans: 12, scanOpts: { square: true }, location: 'Phillip Island' });
await roll('Ektar 100', '35mm', cam.fm2, nikkor, { frames: 36, loaded: day(9, 10), status: 'developed', lab: 'Hillvale', location: 'Daylesford' });
await roll('Tri-X 320', '120', cam.hassy, planar, { frames: 12, loaded: day(10, 20), status: 'at_lab', lab: 'Hillvale' });
await roll('Portra 400', '35mm', cam.fm2, nikkor, { frames: 14, loaded: day(12, 13), location: 'Carlton', notes: { 14: 'Back lane, late sun' } });
await roll('HP5 Plus', '35mm', cam.leica, summicron, { frames: 5, loaded: day(12, 21), location: 'Collingwood' });
await roll('Portra 160', '120', cam.hassy, planar, { frames: 3, loaded: day(12, 26) });

// A ratings mix on the black and white roll, for the Library.
const hp5Roll = await call('GET', `/api/rolls/${hp5.id}`);
for (const [n, rating, flag] of [[3, 4, 1], [4, 0, -1], [5, 5, 0], [11, 3, 0]]) {
  const f = hp5Roll.frames.find((x) => x.number === n);
  await call('PATCH', `/api/frames/${f.id}`, { rating, flag });
}

// What's in the fridge.
await buy('Portra 400', '35mm', 6, { price_cents: 2200 });
await buy('HP5 Plus', '35mm', 5, { price_cents: 1200 });
await buy('Gold 200', '35mm', 3, { price_cents: 1300, expires_on: `${year + 1}-03-01` });
await buy('Ektar 100', '120', 2, { price_cents: 1600 });
await buy('Velvia 50', '35mm', 1, { price_cents: 900, expires_on: '2009-11-30', storage: 'freezer', supplier: 'Found in a market' });

await app.listen({ port: 47399, host: '127.0.0.1' });
console.log(`Demo library in ${dir}, at http://127.0.0.1:47399`);
