import { lazy, Suspense, useState } from 'react';
import { patch } from './api.js';
import { ErrorBox } from './ui.jsx';
import { notify } from './toast.jsx';
import FrameMap from './FrameMap.jsx';
import Icon from './icons.jsx';

const SpotPicker = lazy(() => import('./SpotPicker.jsx')); // brings the map library with it

/** A frame's small map, with a button to change where it was taken. onChange gets the changed fields. */
export default function FrameLocation({ frame, others, start, onChange, children }) {
  const [open, setOpen] = useState(false);
  const has = frame.lat != null && frame.lat !== '';
  return (
    <div>
      <FrameMap frame={frame} />
      <button type="button" className="small" onClick={() => setOpen(true)}><Icon name="pin" size={18} /> {has ? 'Change location' : 'Add a location'}</button>
      {children}
      {open && (
        <Suspense fallback={null}>
          <SpotPicker frame={frame} others={others} start={start} onClose={() => setOpen(false)} onDone={(change) => { setOpen(false); onChange(change); }} />
        </Suspense>
      )}
    </div>
  );
}

const saved = () => window.dispatchEvent(new Event('rolls-changed'));

/** The same, saved as soon as a spot is chosen, with Undo. written: the scan already has its metadata. */
export function SavedLocation({ frame, written, ...rest }) {
  const [error, setError] = useState(null);
  const save = async (change) => {
    const { lat, lng, place_point, location } = frame;
    setError(null);
    try {
      await patch(`/api/frames/${frame.id}`, change);
      saved();
      const did = change.lat == null ? `Removed frame ${frame.number}'s location.` : `${lat == null ? 'Placed' : 'Moved'} frame ${frame.number}.`;
      notify(`${did}${written ? ' Write its metadata again to update the scan.' : ''}`, async () => {
        try { await patch(`/api/frames/${frame.id}`, { lat, lng, place_point, location }); } catch (e) { notify(e.message); }
        saved();
      });
    } catch (e) { setError(e); }
  };
  return <FrameLocation frame={frame} onChange={save} {...rest}><ErrorBox error={error} /></FrameLocation>;
}
