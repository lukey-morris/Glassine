import fs from 'node:fs';
import { badRequest, HttpError } from '../util.js';
import { plain, placeLabel, searchCities, findPoint, fillPoints, unfillPoints } from '../places.js';

const { version } = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url)));

/** A short label from an OpenStreetMap result: the place itself, its city, region and country. */
function osmLabel(r) {
  const a = r.address || {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  return placeLabel([r.name || street, r.name ? null : a.suburb, a.city || a.town || a.village || a.municipality, a.state || a.region, a.country])
    || r.display_name;
}

export default async function placeRoutes(app, { db, config }) {
  /** While typing: places used before, then towns, cities and suburbs. Nothing leaves this computer. */
  app.get('/api/places', async (req) => {
    const q = String(req.query.q || '').slice(0, 200);
    const words = plain(q).split(' ').filter(Boolean);
    const used = db.prepare(`SELECT location AS label, lat, lng, COUNT(*) AS n FROM (
        SELECT location, lat, lng FROM film_roll UNION ALL
        SELECT location, CASE WHEN place_point = 1 THEN lat END, CASE WHEN place_point = 1 THEN lng END FROM frame)
      WHERE location <> '' GROUP BY location, lat, lng ORDER BY lat IS NULL, n DESC`).all();
    const seen = new Set();
    const mine = used.filter((p) => {
      if (seen.has(p.label) || !words.every((w) => ` ${plain(p.label)}`.includes(` ${w}`))) return false;
      return seen.add(p.label);
    }).slice(0, 5).map(({ label, lat, lng }) => ({ label, lat, lng, used: true }));
    // A place typed before without a point is no help over the same place with one.
    return [...mine, ...searchCities(q).filter((c) => !mine.some((m) => m.label === c.label && m.lat != null))];
  });

  // Where a name typed without choosing a suggestion will go on the map, or null.
  app.get('/api/places/guess', async (req) => ({ place: findPoint(db, String(req.query.q || '').slice(0, 200)) }));

  app.post('/api/places/fill', async () => ({ placed: fillPoints(db) }));
  app.post('/api/places/unfill', async (req) => {
    const b = req.body || {};
    if (!b.place || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) throw badRequest('Choose a place');
    unfillPoints(db, b);
    return { ok: true };
  });

  // The whole map, for streets and landmarks. OpenStreetMap's search service allows this only when
  // someone asks for it (not on each key press), at most once a second, with results kept.
  // https://operations.osmfoundation.org/policies/nominatim/
  const kept = new Map();
  let next = 0;
  app.get('/api/places/map', async (req) => {
    const q = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (q.length < 2) throw badRequest('Type a place to search for');
    const key = q.toLowerCase();
    if (kept.has(key)) return kept.get(key);
    const wait = Math.max(0, next - Date.now());
    next = Date.now() + wait + 1100;
    if (wait) await new Promise((f) => setTimeout(f, wait));
    const url = `${config.placeSearchUrl}?${new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: '8', 'accept-language': 'en' })}`;
    let list;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': `Glassine/${version} (+https://github.com/morris-industries/glassine)` } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      list = await res.json();
    } catch (e) {
      req.log.warn(e);
      throw new HttpError(502, "Couldn't reach the map search. You can still type the place yourself.");
    }
    const seen = new Set();
    const out = list.map((r) => ({ label: osmLabel(r), lat: Number(r.lat), lng: Number(r.lon) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !seen.has(p.label) && seen.add(p.label));
    if (kept.size > 200) kept.delete(kept.keys().next().value);
    kept.set(key, out);
    return out;
  });
}
