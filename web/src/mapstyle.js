// The Map tab's look: OpenFreeMap's OpenStreetMap data drawn in Glassine's own greys, light or dark,
// so the only colour on the map is the frames. Field names are from https://openmaptiles.org/schema/.
import { feature } from 'topojson-client';
import land from 'world-atlas/land-110m.json';

const HOST = 'https://tiles.openfreemap.org';
const COLOURS = {
  light: { land: '#f1f1f2', water: '#d3d9df', green: '#e3e9e2', built: '#eaebed', building: '#e1e2e5', road: '#ffffff', edge: '#d6d8dc', rail: '#cfd1d6', border: '#b3b6bd', text: '#4a4c52', soft: '#777a82', wet: '#7a8794' },
  dark: { land: '#2a2a2e', water: '#15181d', green: '#28312b', built: '#303034', building: '#38383d', road: '#4a4a51', edge: '#222225', rail: '#45454b', border: '#6c6c75', text: '#dcdce0', soft: '#a1a1a8', wet: '#7f8b99' },
};

const name = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
const by = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const is = (...classes) => ['match', ['get', 'class'], classes, true, false];

/** Fiji and far-east Russia cross the 180° line. Without this their outlines are drawn back across the whole map. */
function unwrap(ring) {
  let shift = 0;
  const out = ring.map(([x, y], i) => {
    const jump = i ? x - ring[i - 1][0] : 0;
    if (Math.abs(jump) > 180) shift -= Math.sign(jump) * 360;
    return [x + shift, y];
  });
  return shift ? ring : out; // Antarctica goes all the way round, so it's fine as it is
}
const coast = (() => {
  const f = feature(land, land.objects.land);
  const fix = (g) => ({ ...g, coordinates: g.type === 'Polygon' ? g.coordinates.map(unwrap) : g.coordinates.map((p) => p.map(unwrap)) });
  return f.type === 'Feature' ? { ...f, geometry: fix(f.geometry) } : { ...f, features: f.features.map((x) => ({ ...x, geometry: fix(x.geometry) })) };
})();

/** `online` false: the detailed map can't be reached, so draw the coastlines that come with the app. */
export function mapStyle(theme, online) {
  const c = COLOURS[theme];
  const layer = (id, type, source, extra) => ({ id, type, source: 'map', 'source-layer': source, ...extra });
  const line = (id, source, filter, color, width, extra = {}) => layer(id, 'line', source, {
    filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra.paint }, ...(extra.minzoom ? { minzoom: extra.minzoom } : {}),
  });
  const text = (id, source, filter, size, color, extra = {}) => layer(id, 'symbol', source, {
    ...(filter ? { filter } : {}), ...(extra.minzoom ? { minzoom: extra.minzoom } : {}), ...(extra.maxzoom ? { maxzoom: extra.maxzoom } : {}),
    layout: { 'text-field': name, 'text-font': [extra.bold ? 'Noto Sans Bold' : 'Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...extra.layout },
    paint: { 'text-color': color, 'text-halo-color': c.land, 'text-halo-width': 1.5 },
  });
  const major = is('motorway', 'trunk', 'primary'), middle = is('secondary', 'tertiary'), minor = is('minor', 'service');
  const wide = by(5, 0.6, 10, 2, 14, 6, 18, 24), mid = by(9, 0.5, 14, 4, 18, 18), thin = by(12, 0.5, 15, 3, 18, 12);
  const edge = (w) => ['interpolate', ['exponential', 1.5], ['zoom'], ...w.slice(3).map((v, i) => (i % 2 ? v + 1.5 : v))];
  return {
    version: 8,
    glyphs: `${HOST}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      land: { type: 'geojson', data: coast },
      map: { type: 'vector', url: `${HOST}/planet` },
    },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': online ? c.land : c.water } },
      { id: 'coast', type: 'fill', source: 'land', layout: { visibility: online ? 'none' : 'visible' }, paint: { 'fill-color': c.land } },
      layer('built', 'fill', 'landuse', { filter: is('residential', 'commercial', 'industrial', 'retail'), paint: { 'fill-color': c.built } }),
      layer('woods', 'fill', 'landcover', { filter: is('wood', 'grass'), paint: { 'fill-color': c.green } }),
      layer('parks', 'fill', 'park', { paint: { 'fill-color': c.green } }),
      layer('water', 'fill', 'water', { filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': c.water } }),
      line('rivers', 'waterway', ['!=', ['get', 'brunnel'], 'tunnel'], c.water, by(8, 0.5, 14, 2, 18, 8)),
      layer('buildings', 'fill', 'building', { minzoom: 14, paint: { 'fill-color': c.building } }),
      line('paths', 'transportation', is('path', 'track'), c.edge, by(14, 0.5, 18, 2), { minzoom: 14, paint: { 'line-dasharray': [2, 2] } }),
      line('rail', 'transportation', is('rail', 'transit'), c.rail, by(9, 0.5, 14, 1.2, 18, 3), { minzoom: 9 }),
      line('minor-edge', 'transportation', minor, c.edge, edge(thin), { minzoom: 13 }),
      line('middle-edge', 'transportation', middle, c.edge, edge(mid), { minzoom: 10 }),
      line('major-edge', 'transportation', major, c.edge, edge(wide), { minzoom: 6 }),
      line('minor', 'transportation', minor, c.road, thin, { minzoom: 12 }),
      line('middle', 'transportation', middle, c.road, mid, { minzoom: 9 }),
      line('major', 'transportation', major, c.road, wide, { minzoom: 5 }),
      line('states', 'boundary', ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], c.border, 0.6, { minzoom: 3, paint: { 'line-dasharray': [3, 2] } }),
      line('countries', 'boundary', ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], c.border, by(2, 0.6, 8, 1.6)),
      text('water-names', 'water_name', ['==', ['geometry-type'], 'Point'], 12, c.wet),
      text('street-names', 'transportation_name', null, by(13, 10, 18, 14), c.soft, { minzoom: 13, layout: { 'symbol-placement': 'line' } }),
      text('landmarks', 'poi', ['<=', ['get', 'rank'], 14], 11, c.soft, { minzoom: 15 }),
      text('suburbs', 'place', is('suburb', 'quarter', 'neighbourhood', 'village', 'hamlet'), 12, c.soft, { minzoom: 11 }),
      text('towns', 'place', is('town'), by(8, 11, 14, 16), c.text, { minzoom: 8 }),
      text('cities', 'place', is('city'), by(4, 11, 12, 20), c.text, { minzoom: 4, maxzoom: 15, bold: true }),
      text('state-names', 'place', is('state', 'province'), 11, c.soft, { minzoom: 5, maxzoom: 8, layout: { 'text-transform': 'uppercase', 'text-letter-spacing': 0.1 } }),
      text('country-names', 'place', is('country'), by(2, 10, 6, 16), c.text, { maxzoom: 8, bold: true }),
    ],
  };
}
