// Place search for Location fields. Towns, cities and suburbs come with the app
// (GeoNames, CC BY 4.0), most populous first, so suggestions work offline and as you type.
import fs from 'node:fs';
import zlib from 'node:zlib';

/** Lower case, no accents or punctuation, doubled letters as one ("Manilla" finds Manila), Saint as St. */
export const plain = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’.]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\bsaint\b/g, 'st').replace(/(\p{L})\1+/gu, '$1');

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const country = (cc) => { try { return countryNames.of(cc) || cc; } catch { return cc; } };

/** "Fitzroy, Victoria, Australia", without repeats like "Tokyo, Tokyo, Japan". */
export function placeLabel(parts) {
  const out = [];
  for (const p of parts) if (p && !out.some((x) => plain(p).includes(plain(x)) || plain(x) === plain(p))) out.push(p);
  return out.join(', ');
}

let cities = null;
function load() {
  if (cities) return cities;
  const countries = new Map();
  cities = zlib.gunzipSync(fs.readFileSync(new URL('./places.tsv.gz', import.meta.url))).toString('utf8').split('\n').map((line) => {
    const [name, region, cc, lat, lng] = line.split('\t');
    if (!countries.has(cc)) countries.set(cc, { name: country(cc), key: ` ${plain(country(cc))} ${cc.toLowerCase()} ${{ GB: 'uk', US: 'usa', AE: 'uae' }[cc] || ''}` });
    return { name, region, cc, lat, lng, key: ` ${plain(name)}`, country: countries.get(cc) };
  });
  return cities;
}

/** Best matches for what's been typed so far, e.g. "melb", "fitzroy vic" or "Manilla, Philippines". */
export function searchCities(text, limit = 6) {
  const words = plain(text).split(' ').filter(Boolean);
  if (!words.length || words.join('').length < 2) return [];
  const starts = ` ${words[0]}`;
  const whole = ` ${words.join(' ')}`;
  const nameOnly = ` ${plain(String(text).split(',')[0])}`;
  let exact = null; // the biggest place with just this name
  const found = [[], []]; // name starts with what's typed, or the words are spread over name, region and country
  for (const c of load()) {
    if (!c.key.includes(starts)) continue;
    const begins = c.key.startsWith(whole);
    if (!begins && words.length > 1 && !c.key.includes(whole)) {
      const all = `${c.key} ${plain(c.region)}${c.country.key}`;
      if (!words.every((w) => all.includes(` ${w}`))) continue;
    }
    if (!exact && c.key === nameOnly) exact = c;
    const list = found[begins || c.key === nameOnly ? 0 : 1];
    if (list.length < limit) list.push(c);
  }
  // Bigger places first, but a small one with exactly this name is never pushed off the list.
  if (exact && !found[0].includes(exact)) found[0].splice(1, 0, exact);
  return found.flat().slice(0, limit).map((c) => ({ label: placeLabel([c.name, c.region, c.country.name]), lat: Number(c.lat), lng: Number(c.lng) }));
}

/**
 * The one place a typed name clearly means, or null when it could be several.
 * "Manilla, Philippines", "Fitzroy vic" and "Byron Bay" are clear; so is a big city by its name alone.
 * "Richmond" isn't, and neither is an everyday word like "Home" that some village is also called.
 */
const BIG = 1500; // the list is ordered by population: roughly cities of 400,000 and up
const matched = new Map(); // one name is often looked up for a whole roll of frames
export function matchCity(text) {
  if (!matched.has(text)) {
    if (matched.size > 500) matched.clear();
    matched.set(text, clearMatch(text));
  }
  return matched.get(text);
}
function clearMatch(text) {
  const words = plain(text).split(' ').filter(Boolean);
  if (!words.length) return null;
  const comma = String(text).includes(',') ? plain(String(text).split(',')[0]).split(' ').filter(Boolean).length : 0;
  let best = null, same = 0; // best: the biggest place with the most words in its own name
  load().forEach((c, i) => {
    if (!c.key.startsWith(` ${words[0]}`)) return;
    const own = c.key.trim().split(' ').length;
    if (own > words.length || (comma && own !== comma) || c.key !== ` ${words.slice(0, own).join(' ')}`) return;
    const rest = words.slice(own);
    const area = ` ${plain(c.region)}${c.country.key}`;
    if (!rest.every((w) => w.length > 1 && area.includes(` ${w}`))) return;
    if (!best || own > best.own) { best = { c, i, own, rest: rest.length }; same = 1; } else if (own === best.own) same++;
  });
  if (!best) return null;
  if (!best.rest && best.i >= BIG && (same > 1 || best.own < 2)) return null;
  return { label: placeLabel([best.c.name, best.c.region, best.c.country.name]), lat: Number(best.c.lat), lng: Number(best.c.lng) };
}

const SKIP = 'places_skip'; // names someone said were put in the wrong spot, so they aren't put there again
const same = (s) => String(s).trim().toLowerCase();
const skipped = (db) => JSON.parse(db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(SKIP) || '[]');

/** A point for a place name typed without choosing a suggestion: where it was used before, else a clear match. */
export function findPoint(db, text) {
  if (!text || !String(text).trim() || skipped(db).includes(same(text))) return null;
  const used = db.prepare(`SELECT lat, lng FROM (SELECT location, lat, lng FROM film_roll UNION ALL SELECT location, lat, lng FROM frame WHERE place_point = 1)
    WHERE location = ? AND lat IS NOT NULL AND lng IS NOT NULL GROUP BY lat, lng ORDER BY COUNT(*) DESC LIMIT 1`).get(text);
  return used ? { label: text, ...used } : matchCity(text);
}

/** Give rolls and frames that only have a place name their point. Returns what was placed, so it can be shown and undone. */
export function fillPoints(db) {
  const todo = new Map();
  for (const [table, key] of [['film_roll', 'roll_ids'], ['frame', 'frame_ids']]) {
    for (const r of db.prepare(`SELECT id, location FROM ${table} WHERE location <> '' AND lat IS NULL`).all()) {
      if (!todo.has(r.location)) todo.set(r.location, { place: r.location, roll_ids: [], frame_ids: [] });
      todo.get(r.location)[key].push(r.id);
    }
  }
  const placed = [];
  db.transaction(() => {
    const roll = db.prepare('UPDATE film_roll SET lat = ?, lng = ? WHERE id = ?');
    const frame = db.prepare('UPDATE frame SET lat = ?, lng = ?, place_point = 1 WHERE id = ?');
    for (const t of todo.values()) {
      const at = findPoint(db, t.place);
      if (!at) continue;
      for (const id of t.roll_ids) roll.run(at.lat, at.lng, id);
      for (const id of t.frame_ids) frame.run(at.lat, at.lng, id);
      placed.push({ ...t, ...at });
    }
  })();
  return placed;
}

/** Take back one result of fillPoints and don't guess that name again. */
export function unfillPoints(db, { place, lat, lng, roll_ids = [], frame_ids = [] }) {
  db.transaction(() => {
    const roll = db.prepare('UPDATE film_roll SET lat = NULL, lng = NULL WHERE id = ? AND location = ? AND lat = ? AND lng = ?');
    const frame = db.prepare('UPDATE frame SET lat = NULL, lng = NULL, place_point = NULL WHERE id = ? AND location = ? AND lat = ? AND lng = ? AND place_point = 1');
    for (const id of roll_ids) roll.run(id, place, lat, lng);
    for (const id of frame_ids) frame.run(id, place, lat, lng);
    db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(SKIP, JSON.stringify([...new Set([...skipped(db), same(place)])]));
  })();
}
