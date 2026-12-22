import { useEffect, useRef, useState } from 'react';
import { Marker } from 'maplibre-gl';
import { makeMap } from './basemap.js';

export default function FrameMapCanvas({ lat, lng, zoom }) {
  const el = useRef(), map = useRef(), pin = useRef();
  const [note, setNote] = useState(null);
  useEffect(() => {
    let remove;
    try {
      [map.current, remove] = makeMap(el.current, (ok) => setNote(ok ? null : "The detailed map can't load right now."), { compact: true, center: [lng, lat], zoom, scrollZoom: false });
    } catch { setNote("The map can't be drawn because this computer's graphics support is turned off."); return undefined; }
    const dot = document.createElement('span');
    dot.className = 'pin';
    dot.style.width = dot.style.height = '18px';
    pin.current = new Marker({ element: dot }).setLngLat([lng, lat]).addTo(map.current);
    return () => { remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!map.current) return;
    pin.current.setLngLat([lng, lat]);
    map.current.jumpTo({ center: [lng, lat], zoom });
  }, [lat, lng, zoom]);
  return <><div ref={el} className="map-canvas" />{note && <div className="map-note small">{note}</div>}</>;
}
