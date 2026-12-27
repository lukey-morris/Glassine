// The map itself, shared by the Map tab and the small map on a frame. Import it lazily: the map library is big.
import { Map as MapGL, AttributionControl, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { coast } from './coast.js';
import { mapStyle } from './mapstyle.js';
import { resolvedTheme, onThemeChange } from './theme.js';

setWorkerUrl(workerUrl); // served by Glassine itself

/** Returns [map, remove]. Throws when graphics support is off. onReach(ok) says whether the detailed map can be loaded. */
export function makeMap(container, onReach, { compact = false, ...options } = {}) {
  let online = true, theme = resolvedTheme();
  const m = new MapGL({
    container, style: mapStyle(theme, online, coast), minZoom: 1, maxZoom: 19,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false, ...options,
  });
  m.touchZoomRotate.disableRotation();
  m.keyboard.disableRotation();
  m.addControl(new AttributionControl({ compact }));
  m.addControl(new NavigationControl({ showCompass: false }), 'top-left');
  const reach = (ok) => {
    if (online === ok) return;
    online = ok;
    onReach(ok);
    if (m.isStyleLoaded()) paint(); else m.once('idle', paint);
  };
  // Coastlines come with the app, so the map still makes sense with no connection.
  const paint = () => m.setStyle(mapStyle(theme, online, coast), { diff: true });
  m.on('error', (e) => { if (e.sourceId === 'map' || /openfreemap|fetch/i.test(e.error?.message + e.error?.url)) reach(false); });
  m.on('data', (e) => { if (e.sourceId === 'map' && e.tile?.state === 'loaded') reach(true); });
  const offTheme = onThemeChange(() => { theme = resolvedTheme(); paint(); });
  return [m, () => { offTheme(); m.remove(); }];
}
