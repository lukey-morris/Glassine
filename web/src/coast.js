// The world's coastlines, for the map when there's no connection.
import { feature } from 'topojson-client';
import land from 'world-atlas/land-110m.json';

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
export const coast = (() => {
  const f = feature(land, land.objects.land);
  const fix = (g) => ({ ...g, coordinates: g.type === 'Polygon' ? g.coordinates.map(unwrap) : g.coordinates.map((p) => p.map(unwrap)) });
  return f.type === 'Feature' ? { ...f, geometry: fix(f.geometry) } : { ...f, features: f.features.map((x) => ({ ...x, geometry: fix(x.geometry) })) };
})();
