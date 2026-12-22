import { lazy, Suspense } from 'react';

const Canvas = lazy(() => import('./FrameMapCanvas.jsx')); // the map library is only loaded when a frame has a location

/** Where a frame was taken, on a small map. Nothing when it has no point. */
export default function FrameMap({ frame }) {
  const has = [frame.lat, frame.lng].every((v) => v != null && v !== '' && Number.isFinite(Number(v)));
  const lat = Number(frame.lat), lng = Number(frame.lng);
  if (!has || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const near = !!frame.place_point; // the middle of a chosen town or suburb, not where the camera was
  return (
    <div>
      <div className="map frame-map" role="group" aria-label={`Map of where frame ${frame.number ?? ''} was taken`}>
        <Suspense fallback={null}><Canvas lat={lat} lng={lng} zoom={near ? 11 : 14} /></Suspense>
      </div>
      <div className="muted small" style={{ marginTop: 4 }}>{near ? `Somewhere in ${frame.location || 'this area'}` : <>{frame.location && `${frame.location} · `}<span className="mono">{lat.toFixed(5)}, {lng.toFixed(5)}</span></>}</div>
    </div>
  );
}
