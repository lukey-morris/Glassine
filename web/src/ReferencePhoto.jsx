import { useState } from 'react';
import { del } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';

/** The photo taken with the phone when the frame was shot. Click to enlarge or remove it. */
export default function ReferencePhoto({ frame, onRemoved }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  if (!frame?.photo) return null;
  const src = `/api/frames/${frame.id}/photo?v=${encodeURIComponent(frame.photo)}`;
  const remove = async () => { setError(null); try { await del(`/api/frames/${frame.id}/photo`); setOpen(false); onRemoved(); } catch (e) { setError(e); } };
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <button type="button" className="ghost" style={{ padding: 0 }} onClick={() => setOpen(true)} aria-label={`Reference photo for frame ${frame.number}`}>
        <img className="thumb-sm" loading="lazy" src={src} alt="" />
      </button>
      {open && (
        <Modal title={`Frame ${frame.number}: reference photo`} onClose={() => setOpen(false)}>
          <div className="stack">
            <img src={src} alt={`Reference photo for frame ${frame.number}`} style={{ width: '100%', maxHeight: '65vh', objectFit: 'contain' }} />
            <ErrorBox error={error} />
            {onRemoved && <div><button className="danger" onClick={remove}>Remove this photo</button></div>}
          </div>
        </Modal>
      )}
    </span>
  );
}
