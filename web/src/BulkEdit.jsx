import { useState } from 'react';
import { post } from './api.js';
import PlaceInput from './PlaceInput.jsx';
import GearPicker from './picker.jsx';
import { MODE_LABEL } from './format.js';
import { Modal, ErrorBox } from './ui.jsx';

/** Change several frames together. Only the ticked fields change; typing in one ticks it. */
export default function BulkEdit({ frameIds, lenses, onClose, onDone }) {
  const [v, setV] = useState({ lens_id: '', date: '', time: '', location: '', filter: '', exposure_mode: '', notes: '' });
  const [place, setPlace] = useState(null);
  const [on, setOn] = useState({});
  const [append, setAppend] = useState(true);
  const [error, setError] = useState(null);
  const ids = [...new Set(frameIds)];
  const set = (k, x) => { setV({ ...v, [k]: x }); setOn({ ...on, [k === 'time' ? 'date' : k]: true }); };
  const save = async (e) => {
    e.preventDefault();
    setError(null);
    const s = {};
    if (on.lens_id) s.lens_id = v.lens_id ? Number(v.lens_id) : null;
    if (on.date) s.taken_at = v.date ? v.date + (v.time ? `T${v.time.length === 5 ? `${v.time}:00` : v.time}` : '') : null;
    if (on.location) s.location = v.location.trim() || null;
    if (on.filter) s.filter = v.filter.split(',').map((x) => x.trim()).filter(Boolean).join(', ') || null;
    if (on.exposure_mode) s.exposure_mode = v.exposure_mode || null;
    if (on.notes && !append) s.notes = v.notes.trim() || null;
    try {
      await post('/api/frames/bulk', { frame_ids: ids, set: s, place: on.location && place ? { lat: place.lat, lng: place.lng } : undefined, append_notes: on.notes && append ? v.notes : undefined });
      onDone(ids.length);
    } catch (err) { setError(err); }
  };
  const row = (k, label, input) => (
    <div className="bulk-row">
      <label className="check"><input type="checkbox" checked={!!on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} /> {label}</label>
      {input}
    </div>
  );
  return (
    <Modal title={`Edit ${ids.length} frame${ids.length === 1 ? '' : 's'}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <p className="muted small" style={{ margin: 0 }}>Only ticked fields change. A ticked field left empty is cleared.</p>
        {row('lens_id', 'Lens', (
          <GearPicker kind="lenses" list={lenses} empty="Same as the roll" value={v.lens_id} onChange={(x) => set('lens_id', x)} />))}
        {row('date', 'Date taken', (
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input type="date" aria-label="Date taken" value={v.date} onChange={(e) => set('date', e.target.value)} />
            <input type="time" aria-label="Time taken (optional)" title="Optional. Leave empty if you only know the day." value={v.time} onChange={(e) => set('time', e.target.value)} />
          </div>))}
        {row('location', 'Location', <PlaceInput value={v.location} onChange={(x, p) => { set('location', x); setPlace(p); }} />)}
        {row('filter', 'Filters', <input aria-label="Filters" value={v.filter} placeholder="e.g. Yellow, ND8" onChange={(e) => set('filter', e.target.value)} />)}
        {row('exposure_mode', 'Exposure mode', (
          <select aria-label="Exposure mode" value={v.exposure_mode} onChange={(e) => set('exposure_mode', e.target.value)}>
            <option value="">—</option>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>))}
        {row('notes', 'Notes', (
          <div>
            <textarea aria-label="Notes" value={v.notes} onChange={(e) => set('notes', e.target.value)} />
            <label className="check small"><input type="checkbox" checked={append} onChange={(e) => setAppend(e.target.checked)} /> Add to each frame's existing note</label>
          </div>))}
        <ErrorBox error={error} />
        <button className="primary big" type="submit" disabled={!Object.values(on).some(Boolean)}>Change {ids.length} frame{ids.length === 1 ? '' : 's'}</button>
      </form>
    </Modal>
  );
}
