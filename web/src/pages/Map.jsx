import { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapGL, Marker, NavigationControl, AttributionControl, LngLatBounds, MercatorCoordinate, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { mapStyle } from '../mapstyle.js';
import { resolvedTheme, onThemeChange } from '../theme.js';
import { get, post } from '../api.js';
import { useLoad, Loading, ErrorBox, Empty } from '../ui.jsx';
import { when, plural } from '../format.js';
import { Stars } from '../rating.jsx';
import PlaceInput from '../PlaceInput.jsx';

setWorkerUrl(workerUrl); // served by Glassine itself
const CELL = 46; // pixels: frames closer than this share a marker
const boundsOf = (frames) => frames.reduce((b, f) => b.extend([f.lng, f.lat]), new LngLatBounds());

export default function MapPage() {
  const [found, setFound] = useState([]); // typed names Glassine has just put on the map itself
  const state = useLoad(async () => {
    const d = await get('/api/map', { cache: false });
    if (!d.places.length) return d;
    const { placed } = await post('/api/places/fill', {}).catch(() => ({ placed: [] })); // offline or read-only: show the map as it is
    if (!placed.length) return d;
    setFound((f) => [...f, ...placed]);
    return get('/api/map', { cache: false });
  });
  const wrong = async (p) => {
    await post('/api/places/unfill', p);
    setFound((f) => f.filter((x) => x !== p));
    state.reload();
  };
  return (
    <div>
      <Loading state={state}>{(d) => <MapView data={d} reload={state.reload} found={found} onWrong={wrong} />}</Loading>
    </div>
  );
}

function MapView({ data, reload, found, onWrong }) {
  const el = useRef(), map = useRef(), placingRef = useRef(null);
  const [placing, setPlacing] = useState(null); // a place name waiting for a click on the map
  const [search, setSearch] = useState('');
  const [undo, setUndo] = useState(null);
  const [open, setOpen] = useState(null); // frames of the clicked marker
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState(null);
  placingRef.current = placing;
  const frames = useMemo(() => data.frames, [data]);

  useEffect(() => {
    let online = true, theme = resolvedTheme(), m;
    try {
      m = new MapGL({
        container: el.current, style: mapStyle(theme, online), center: [0, 20], zoom: 1, minZoom: 1, maxZoom: 19,
        dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
      });
    } catch { setError(new Error("The map can't be drawn because this computer's graphics support is turned off.")); return undefined; }
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.addControl(new AttributionControl({ compact: false }));
    m.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    map.current = m;
    const reach = (ok) => {
      if (online === ok) return;
      online = ok;
      setOffline(!ok);
      if (m.isStyleLoaded()) paint(); else m.once('idle', paint);
    };
    // Coastlines come with the app, so the map still makes sense with no connection.
    const paint = () => m.setStyle(mapStyle(theme, online), { diff: true });
    m.on('error', (e) => { if (e.sourceId === 'map' || /openfreemap|fetch/i.test(e.error?.message + e.error?.url)) reach(false); });
    m.on('data', (e) => { if (e.sourceId === 'map' && e.tile?.state === 'loaded') reach(true); });
    const offTheme = onThemeChange(() => { theme = resolvedTheme(); paint(); });
    m.on('click', (e) => {
      if (!placingRef.current) { setOpen(null); return; }
      const at = e.lngLat.wrap();
      put(+at.lat.toFixed(6), +at.lng.toFixed(6));
    });
    setReady(true);
    return () => { offTheme(); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const put = async (lat, lng) => {
    const p = placingRef.current;
    setPlacing(null); setOpen(null); setError(null);
    try {
      await post('/api/frames/bulk', { frame_ids: p.frame_ids, set: { lat, lng } });
      setUndo(p); reload();
      if (map.current && !map.current.getBounds().contains([lng, lat])) map.current.jumpTo({ center: [lng, lat], zoom: 10 });
    } catch (err) { setError(err); }
  };
  const startPlacing = (p) => { setUndo(null); setSearch(p.move ? '' : p.place); setPlacing(p); };

  // Fit once, when the first frames show up; later changes shouldn't move the map under you.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !frames.length || !map.current) return;
    fitted.current = true;
    map.current.fitBounds(boundsOf(frames), { padding: 50, maxZoom: 12, animate: false });
  }, [frames, ready]);

  // One marker per group of nearby frames, regrouped at each zoom level.
  useEffect(() => {
    const m = map.current;
    if (!m) return undefined;
    let pins = [];
    const clear = () => { pins.forEach((p) => p.remove()); pins = []; };
    const draw = () => {
      clear();
      const cells = new Map();
      const size = 512 * 2 ** m.getZoom(); // the world's width in pixels at this zoom
      for (const f of frames) {
        const p = MercatorCoordinate.fromLngLat([f.lng, f.lat]);
        const k = `${Math.floor(p.x * size / CELL)}:${Math.floor(p.y * size / CELL)}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(f);
      }
      for (const fs of cells.values()) {
        const lat = fs.reduce((n, f) => n + f.lat, 0) / fs.length, lng = fs.reduce((n, f) => n + f.lng, 0) / fs.length;
        const same = fs.every((f) => f.lat === fs[0].lat && f.lng === fs[0].lng);
        const px = fs.length === 1 ? 18 : Math.min(44, 26 + Math.log2(fs.length) * 3);
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'pin';
        pin.textContent = fs.length > 1 ? String(fs.length) : '';
        pin.title = plural(fs.length, 'frame');
        pin.style.width = pin.style.height = `${px}px`;
        pin.addEventListener('click', (e) => {
          if (placingRef.current) return; // the click means "here", so let the map have it
          e.stopPropagation();
          if (!same && m.getZoom() < 15) m.fitBounds(boundsOf(fs), { padding: 60, maxZoom: 16 });
          setOpen(fs);
        });
        pins.push(new Marker({ element: pin }).setLngLat([lng, lat]).addTo(m));
      }
    };
    draw();
    m.on('zoomend', draw);
    return () => { m.off('zoomend', draw); clear(); };
  }, [frames, ready]);

  const undoPlace = async () => {
    try {
      if (undo.move) for (const f of undo.move) await post('/api/frames/bulk', { frame_ids: [f.id], set: { lat: f.lat, lng: f.lng } });
      else await post('/api/frames/bulk', { frame_ids: undo.frame_ids, set: { lat: null, lng: null } });
      setUndo(null); setOpen(null); reload();
    } catch (e) { setError(e); }
  };
  const finder = <PlaceInput label="Find it by name, or click the map" start value={search} onChange={(text, p) => { setSearch(text); if (p) put(p.lat, p.lng); }} />;

  return (
    <div className="map-grid">
      <div className={`map ${placing ? 'placing' : ''}`}>
        <div ref={el} className="map-canvas" />
        {placing && <div className="map-note">Click where <strong>{placing.place}</strong> {placing.move?.length > 1 ? 'were taken' : placing.move ? 'was taken' : 'is'} <button className="pill" onClick={() => setPlacing(null)}>Cancel</button></div>}
        {!placing && offline && <div className="map-note">The detailed map can't load right now, so only coastlines are shown.</div>}
      </div>
      <aside className="stack map-panel">
        <h1 style={{ marginBottom: 0 }}>Map</h1>
        <div className="muted" style={{ marginTop: 4 }}>{plural(frames.length, 'frame')} on the map</div>
        <ErrorBox error={error} />
        {undo && <div className="notice row spread small"><span>{undo.move ? 'Moved' : 'Placed'} {plural(undo.frame_ids.length, 'frame')}{undo.move ? '' : ` at ${undo.place}`}.</span><button onClick={undoPlace}>Undo</button></div>}
        {found.length > 0 && (
          <div className="card stack">
            <h3>Found on the map</h3>
            <p className="muted small" style={{ margin: 0 }}>Glassine recognised these place names. The points are written into the scans the next time you write their metadata.</p>
            {found.map((p) => (
              <div key={p.place} className="row spread" style={{ flexWrap: 'nowrap' }}>
                <span>{p.place}{p.label !== p.place && <span className="muted small" style={{ display: 'block' }}>{p.label}</span>}</span>
                <button className="small" style={{ flex: 'none' }} onClick={() => onWrong(p).catch(setError)}>Wrong place</button>
              </div>
            ))}
          </div>
        )}
        {placing?.move && <div className="card stack">{finder}</div>}
        {open && (
          <div className="stack">
            {!placing && <button onClick={() => startPlacing({ place: open.length === 1 ? 'this frame' : `these ${open.length} frames`, frame_ids: open.map((f) => f.id), move: open })}>Move {open.length === 1 ? 'this frame' : `these ${open.length} frames`}</button>}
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
            <p className="muted small" style={{ margin: 0 }}>These names could be more than one place. Click one, then choose the right place or click the map. The point is also written into the scans the next time you write their metadata.</p>
            {data.places.map((p) => (
              <div key={p.place} className="stack">
              <button className={placing?.place === p.place ? 'primary' : ''} aria-pressed={placing?.place === p.place} style={{ width: '100%', minHeight: 44, justifyContent: 'space-between', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => startPlacing(p)}>
                <span>{p.place}</span><span className="small">{p.frame_ids.length}</span>
              </button>
              {placing?.place === p.place && finder}
              </div>
            ))}
          </div>
        )}
        {!frames.length && !data.places.length && <div className="card"><Empty icon="pin" action={<a className="btn" href="#/library">Open the Library</a>}>Give frames a location, from the Library or the shot logger, and they'll show up here.</Empty></div>}
        <p className="muted small">The map comes from OpenFreeMap, so it sees which area you look at. Your photos and notes stay on this computer.</p>
      </aside>
    </div>
  );
}
