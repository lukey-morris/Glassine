import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { feature } from 'topojson-client';
import land from 'world-atlas/land-110m.json';
import { get, post } from '../api.js';
import { useLoad, Loading, ErrorBox, Empty } from '../ui.jsx';
import { when, plural } from '../format.js';
import { Stars } from '../rating.jsx';

const CELL = 46; // pixels: frames closer than this share a marker

export default function MapPage() {
  const state = useLoad(() => get('/api/map', { cache: false }));
  return (
    <div>
      <Loading state={state}>{(d) => <MapView data={d} reload={state.reload} />}</Loading>
    </div>
  );
}

function MapView({ data, reload }) {
  const el = useRef(), map = useRef(), layer = useRef(), placingRef = useRef(null);
  const [placing, setPlacing] = useState(null); // a place name waiting for a click on the map
  const [undo, setUndo] = useState(null);
  const [open, setOpen] = useState(null); // frames of the clicked marker
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState(null);
  placingRef.current = placing;
  const frames = useMemo(() => data.frames, [data]);

  useEffect(() => {
    const m = L.map(el.current, { worldCopyJump: true, minZoom: 2 }).setView([20, 0], 2);
    map.current = m;
    // Coastlines come with the app, so the map still makes sense with no connection.
    L.geoJSON(feature(land, land.objects.land), { interactive: false, style: { stroke: false, fillColor: '#8a8a8a', fillOpacity: 0.35 } }).addTo(m);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(m);
    tiles.on('tileerror', () => setOffline(true));
    tiles.on('tileload', () => setOffline(false));
    layer.current = L.layerGroup().addTo(m);
    m.on('click', async (e) => {
      const p = placingRef.current;
      if (!p) { setOpen(null); return; }
      const at = e.latlng.wrap();
      setPlacing(null); setError(null);
      try {
        await post('/api/frames/bulk', { frame_ids: p.frame_ids, set: { lat: +at.lat.toFixed(6), lng: +at.lng.toFixed(6) } });
        setUndo(p); reload();
      } catch (err) { setError(err); }
    });
    return () => { m.remove(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Fit once, when the first frames show up; later changes shouldn't move the map under you.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !frames.length) return;
    fitted.current = true;
    map.current.fitBounds(L.latLngBounds(frames.map((f) => [f.lat, f.lng])), { padding: [50, 50], maxZoom: 13 });
  }, [frames]);

  // One marker per group of nearby frames, regrouped at each zoom level.
  useEffect(() => {
    const m = map.current;
    const draw = () => {
      layer.current.clearLayers();
      const cells = new Map();
      for (const f of frames) {
        const p = m.project([f.lat, f.lng]);
        const k = `${Math.floor(p.x / CELL)}:${Math.floor(p.y / CELL)}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(f);
      }
      for (const fs of cells.values()) {
        const lat = fs.reduce((n, f) => n + f.lat, 0) / fs.length, lng = fs.reduce((n, f) => n + f.lng, 0) / fs.length;
        const same = fs.every((f) => f.lat === fs[0].lat && f.lng === fs[0].lng);
        const px = fs.length === 1 ? 18 : Math.min(44, 26 + Math.log2(fs.length) * 3);
        L.marker([lat, lng], {
          icon: L.divIcon({ className: 'pin', html: fs.length > 1 ? String(fs.length) : '', iconSize: [px, px] }),
          title: `${fs.length} frame${fs.length === 1 ? '' : 's'}`, keyboard: true,
        }).on('click', () => {
          if (placingRef.current) return;
          if (!same && m.getZoom() < 16) m.fitBounds(L.latLngBounds(fs.map((f) => [f.lat, f.lng])), { padding: [60, 60], maxZoom: 17 });
          setOpen(fs);
        }).addTo(layer.current);
      }
    };
    draw();
    m.on('zoomend', draw);
    return () => m.off('zoomend', draw);
  }, [frames]);

  const undoPlace = async () => {
    try { await post('/api/frames/bulk', { frame_ids: undo.frame_ids, set: { lat: null, lng: null } }); setUndo(null); setOpen(null); reload(); } catch (e) { setError(e); }
  };

  return (
    <div className="map-grid">
      <div className={`map ${placing ? 'placing' : ''}`}>
        <div ref={el} className="map-canvas" />
        {placing && <div className="map-note">Click where <strong>{placing.place}</strong> is <button className="pill" onClick={() => setPlacing(null)}>Cancel</button></div>}
        {!placing && offline && <div className="map-note">Map images can't load right now, so only coastlines are shown.</div>}
      </div>
      <aside className="stack map-panel">
        <h1 style={{ marginBottom: 0 }}>Map</h1>
        <div className="muted" style={{ marginTop: 4 }}>{plural(frames.length, 'frame')} on the map</div>
        <ErrorBox error={error} />
        {undo && <div className="notice row spread small"><span>Placed {undo.frame_ids.length} frame{undo.frame_ids.length === 1 ? '' : 's'} at {undo.place}.</span><button onClick={undoPlace}>Undo</button></div>}
        {open && (
          <div className="stack">
            {open.map((f) => (
              <a key={f.id} href={`#/rolls/${f.roll_id}?tab=${f.scan_id ? 'sheet' : 'frames'}`} className="row map-frame">
                {f.scan_id ? <img className="thumb-sm" loading="lazy" src={`/api/files/${f.scan_id}/preview`} alt="" /> : <span className="thumb-sm" />}
                <span className="small"><span className="mono">{f.roll_code}</span> frame {f.number} <Stars value={f.rating} />
                  <span className="muted" style={{ display: 'block' }}>{[f.place, f.stock, when(f.taken_at)].filter(Boolean).join(' · ')}</span></span>
              </a>
            ))}
          </div>
        )}
        {data.places.length > 0 && (
          <div className="card stack">
            <h3>Places without a point</h3>
            <p className="muted small" style={{ margin: 0 }}>These frames have a place name but no coordinates. Click one, then click the map. The point is also written into the scans the next time you write their metadata.</p>
            {data.places.map((p) => (
              <button key={p.place} className={placing?.place === p.place ? 'primary' : ''} aria-pressed={placing?.place === p.place} style={{ width: '100%', minHeight: 44, justifyContent: 'space-between', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => { setUndo(null); setPlacing(p); }}>
                <span>{p.place}</span><span className="small">{p.frame_ids.length}</span>
              </button>
            ))}
          </div>
        )}
        {!frames.length && !data.places.length && <div className="card"><Empty icon="pin" action={<a className="btn" href="#/library">Open the Library</a>}>Give frames a location, from the Library or the shot logger, and they'll show up here.</Empty></div>}
        <p className="muted small">Map images come from OpenStreetMap, so it sees which area you look at. Your photos and notes stay on this computer.</p>
      </aside>
    </div>
  );
}
