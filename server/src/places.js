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
  cities = zlib.gunzipSync(fs.readFileSync(new URL('./data/places.tsv.gz', import.meta.url))).toString('utf8').split('\n').map((line) => {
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
