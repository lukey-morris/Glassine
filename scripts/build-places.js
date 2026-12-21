// Rebuilds server/src/data/places.tsv.gz, the towns, cities and suburbs suggested in Location fields.
// Source: GeoNames (CC BY 4.0), as packaged on npm. In an empty folder:
//   npm install cities.json all-the-cities
//   node /path/to/glassine/scripts/build-places.js .
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(path.resolve(process.argv[2] || '.', 'x.js'));
const cities = require('cities.json/cities.json');
const admin = new Map(require('cities.json/admin1.json').map((a) => [a.code, a.name]));

// Populations, to rank results, are only in the second package. Same country and close by, and
// either the same name or (for names spelled differently) in exactly the same spot.
const cell = (lat, lng, cc) => `${Math.floor(lat)}|${Math.floor(lng)}|${cc}`;
const grid = Map.groupBy(require('all-the-cities'), (c) => cell(c.loc.coordinates[1], c.loc.coordinates[0], c.country));
const people = (c) => {
  let same = 0, spot = 0;
  for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) for (const p of grid.get(cell(c.lat + dy, c.lng + dx, c.country)) || []) {
    const off = Math.max(Math.abs(p.loc.coordinates[1] - c.lat), Math.abs(p.loc.coordinates[0] - c.lng));
    if (p.name === c.name && off < 0.3) same = Math.max(same, p.population);
    if (off < 0.005) spot = Math.max(spot, p.population);
  }
  return same || spot;
};

// GeoNames lists these under their local name.
const english = { 'Köln|DE': 'Cologne', 'Hannover|DE': 'Hanover', 'Sevilla|ES': 'Seville', 'Göteborg|SE': 'Gothenburg', 'Genève|CH': 'Geneva',
  'Antwerpen|BE': 'Antwerp', 'Gent|BE': 'Ghent', 'Brugge|BE': 'Bruges' };

const rows = cities.map((c) => ({ ...c, lat: Number(c.lat), lng: Number(c.lng), region: (admin.get(`${c.country}.${c.admin1}`) || '').replace('National Capital Region', 'Metro Manila') }))
  .map((c) => ({ ...c, pop: people(c), name: english[`${c.name}|${c.country}`] || c.name }))
  .sort((a, b) => b.pop - a.pop || a.name.localeCompare(b.name));
const clean = (s) => s.replace(/[\t\n]/g, ' ');
const text = rows.map((c) => [clean(c.name), clean(c.region), c.country, c.lat.toFixed(4), c.lng.toFixed(4)].join('\t')).join('\n');
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/src/data/places.tsv.gz');
fs.writeFileSync(out, zlib.gzipSync(text, { level: 9 }));
console.log(`${rows.length} places, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
