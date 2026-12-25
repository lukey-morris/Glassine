import { useState } from 'react';
import { patch } from './api.js';
import { Modal, DateTime, ErrorBox } from './ui.jsx';
import { date, day, when } from './format.js';
import { notify } from './toast.jsx';

/** A date shown as text that opens a small dialog to change or clear it. save(value) stores it; null clears it. */
export default function EditDate({ label, value, time, save, required, className = 'date-btn', children }) {
  const [draft, setDraft] = useState(null); // null while closed
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const store = async (v) => { await save(v); window.dispatchEvent(new Event('rolls-changed')); };
  const submit = async (e) => {
    e.preventDefault();
    const next = draft || null;
    if (next === (value || null)) { setDraft(null); return; }
    setBusy(true); setError(null);
    try {
      await store(next);
      setDraft(null);
      notify(next ? `${label}: ${time ? when(next) : day(next)}` : `${label}: date cleared`, async () => {
        try { await store(value || null); } catch (err) { notify(`Couldn't undo: ${err.message}`); }
      });
    } catch (err) { setError(err); }
    setBusy(false);
  };
  // The dialog's clicks also reach the row or card this sits in, which would open the roll.
  return (
    <span onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
      <button type="button" className={className} title={`Change the date: ${label}`} onClick={() => { setError(null); setDraft(value || ''); }}>
        {children ?? (value ? (time ? when(value) : day(value)) : 'Add date')}
      </button>
      {draft != null && (
        <Modal title={label} onClose={() => setDraft(null)}>
          <form className="stack" onSubmit={submit}>
            {time
              ? <DateTime label="Date and time (time is optional)" value={draft} required={required} onChange={setDraft} />
              : <label>Date<input type="date" value={date(draft)} required={required} onChange={(e) => setDraft(e.target.value)} /></label>}
            <ErrorBox error={error} />
            <div className="row">
              {!required && draft && <button type="button" onClick={() => setDraft('')}>Clear</button>}
              <button className="primary grow" type="submit" disabled={busy}>Save</button>
            </div>
          </form>
        </Modal>
      )}
    </span>
  );
}

const ROLL_DATES = {
  purchased_on: ['Bought'], expires_on: ['Expires'], loaded_on: ['Loaded', true], finished_on: ['Finished', true],
  sent_on: ['Sent to lab'], returned_on: ['Developed'], scanned_on: ['Scanned'],
};

/** One of a roll's own dates. */
export const RollDate = ({ roll, k, ...rest }) => (
  <EditDate label={ROLL_DATES[k][0]} time={ROLL_DATES[k][1]} value={roll[k]} save={(v) => patch(`/api/rolls/${roll.id}`, { [k]: v })} {...rest} />
);

/** When a frame was taken. */
export const FrameDate = ({ id, value, ...rest }) => (
  <EditDate label="Taken" time value={value} save={(v) => patch(`/api/frames/${id}`, { taken_at: v })} {...rest} />
);
