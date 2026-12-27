import { useEffect, useMemo, useRef, useState } from 'react';
import { LngLat, Marker } from 'maplibre-gl';
import { makeMap } from './basemap.js';
import { Modal } from './ui.jsx';
import PlaceInput from './PlaceInput.jsx';

const has = (f) => [f?.lat, f?.lng].every((v) => v != null && v !== '' && Number.isFinite(Number(v))) && Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180;
const point = (f) => ({ lat: Number(f.lat), lng: Number(f.lng) });
const metres = (a, b) => new LngLat(a.lng, a.lat).distanceTo(new LngLat(b.lng, b.lat));
const far = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const deg = ({ lat, lng }) => `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lng).toFixed(5)}° ${lng < 0 ? 'W' : 'E'}`;

/**
 * Choose where a frame was taken, by moving the map under the viewfinder.
 * others: the rest of the roll, shown by number. start: where to open when none of them has a point.
 * onDone gets what to change on the frame: lat, lng and place_point, and location when the spot came with a name.
 */
export default function SpotPicker({ frame, others = [], start, onDone, onClose }) {
  const before = has(frame) ? point(frame) : null;
  // One number for each spot, the nearest frame first. A point that's only the middle of a town isn't worth copying.
  const near = useMemo(() => {
    const spots = new Map();
    const gap = (f) => Math.abs(f.number - (frame.number || 0));
    for (const f of others.filter((o) => has(o) && !o.place_point).sort((a, b) => gap(a) - gap(b))) {
      const k = `${f.lat},${f.lng}`;
      if (!spots.has(k)) spots.set(k, f);
    }
    return [...spots.values()];
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const first = before || [near[0], ...others, start].filter(has).map(point)[0] || null;
  const el = useRef(), map = useRef(), flying = useRef(false);
  const [at, setAt] = useState(first);
  const [named, setNamed] = useState(null); // the place or frame last gone to: { lat, lng, location, place_point }
  const [search, setSearch] = useState('');
  const [note, setNote] = useState(null);

  const go = (p, zoom = 0) => {
    setAt(point(p)); // straight away, so choosing it before the map gets there still means this spot
    const m = map.current;
    if (!m) return;
    flying.current = true;
    m.flyTo({ center: [Number(p.lng), Number(p.lat)], zoom: Math.max(zoom, m.getZoom()), duration: 500 });
  };
  const copy = (f) => { setNamed({ ...point(f), location: f.location || undefined, place_point: null }); go(f, 15); };
  const find = (text, p) => {
    setSearch(text);
    if (p) { setNamed({ lat: p.lat, lng: p.lng, location: p.label, place_point: 1 }); go(p, 14); }
  };

  useEffect(() => {
    let m, remove;
    try {
      [m, remove] = makeMap(el.current, (ok) => setNote(ok ? null : "The detailed map can't load right now."), {
        compact: true, center: first ? [first.lng, first.lat] : [0, 20], zoom: first ? 15 : 1.5,
        scrollZoom: { around: 'center' }, doubleClickZoom: false, // zooming mustn't move the spot
      });
    } catch { setNote("The map can't be drawn because this computer's graphics support is turned off. You can still search for a place."); return undefined; }
    map.current = m;
    const read = () => { const c = m.getCenter().wrap(); setAt({ lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) }); };
    m.on('dragstart', () => { flying.current = false; });
    m.on('drag', read);
    m.on('moveend', (e) => { if (e.originalEvent && !flying.current) read(); flying.current = false; });
    m.on('click', (e) => go(e.lngLat.wrap()));
    for (const f of near) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pin spot-other';
      b.textContent = f.number;
      b.title = `Same as frame ${f.number}`;
      b.addEventListener('click', (e) => { e.stopPropagation(); copy(f); });
      new Marker({ element: b }).setLngLat([f.lng, f.lat]).addTo(m);
    }
    if (before) {
      const s = document.createElement('span');
      s.className = 'spot-before';
      new Marker({ element: s }).setLngLat([before.lng, before.lat]).addTo(m);
    }
    return () => { remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A name stays with the spot while it's still about there. Only the exact point of a found place counts as "somewhere in" it.
  const off = named && at ? metres(named, at) : Infinity;
  const name = off < 5000 ? named.location : undefined;
  const use = () => onDone({ lat: +at.lat.toFixed(6), lng: +at.lng.toFixed(6), place_point: off < 2 ? named.place_point : null, ...(name ? { location: name } : {}) });
  const moved = before && at ? metres(before, at) : 0;
  const hint = 'Drag the map, or click a spot.';
  const where = !before ? hint : moved < 2 ? `Where it was saved. ${hint}` : `${far(moved)} from where it was saved`;
  return (
    <Modal title={frame.number ? `Where was frame ${frame.number}?` : 'Where was this frame?'} onClose={onClose} wide>
      <div className="map spot-map">
        <div ref={el} className="map-canvas" />
        <div className="spot-search"><PlaceInput value={search} placeholder="Find a place" onChange={find} /></div>
        <div className="spot-finder corners" aria-hidden="true"><i /></div>
        {note && <div className="map-note small spot-note">{note}</div>}
      </div>
      <div className="row spread spot-foot">
        <div aria-live="polite">
          <strong className="num">{at ? deg(at) : 'No location yet'}</strong>
          <div className="muted small">{[name, where].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="row spot-acts">
          {near[0] && <button type="button" onClick={() => copy(near[0])}>Same as frame {near[0].number}</button>}
          {before && <button type="button" className="danger" onClick={() => onDone({ lat: null, lng: null, place_point: null, location: null })}>Remove</button>}
          <button type="button" className="primary" disabled={!at} onClick={use}>Use this spot</button>
        </div>
      </div>
    </Modal>
  );
}
