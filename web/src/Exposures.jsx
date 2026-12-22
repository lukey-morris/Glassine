import { useState } from 'react';
import { post, del, clientId } from './api.js';
import { Modal, Fields, ErrorBox, clean } from './ui.jsx';
import Icon from './icons.jsx';
import { MODE_LABEL, focusLabel, when } from './format.js';

export const MODE_FIELD = { k: 'exposure_mode', label: 'Exposure mode', options: Object.entries(MODE_LABEL) };
export const FOCUS_FIELD = { k: 'focus', label: 'Focus distance (m)', placeholder: 'e.g. 1.5, 5 ft or ∞' };
/** What a form shows for a stored focus distance. */
export const focusText = (f) => (f === 'inf' ? '∞' : f ?? '');

/** Focus distance and exposure mode, where they're known. */
export const exposureExtras = (f) => [f?.focus && `focus ${focusLabel(f.focus)}`, MODE_LABEL[f?.exposure_mode]].filter(Boolean).join(' · ');

export const exposureLine = (e) => [e.aperture && `f/${e.aperture}`, e.shutter, e.exposure_comp && `${e.exposure_comp > 0 ? '+' : ''}${+e.exposure_comp.toFixed(1)} EV`, e.lens_name, exposureExtras(e), e.filter].filter(Boolean).join(' · ') || 'No settings';

/** The second and later exposures of a multiple exposure, to read. */
export function ExtraExposures({ frame }) {
  return (frame.exposures || []).map((e, i) => (
    <div key={e.client_id} style={{ marginTop: 4 }}><strong>Exposure {i + 2}</strong> {exposureLine(e)}{e.notes && <div>{e.notes}</div>}</div>
  ));
}

/** The same exposures, to add, change and delete. */
export default function ExposureList({ rollId, frame, lenses, onChanged }) {
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState(null);
  const list = frame.exposures || [];
  const save = async (ev) => {
    ev.preventDefault(); ev.stopPropagation(); // it opens over the frame's own form
    setError(null);
    const { lens_id, aperture, shutter, exposure_comp, focus, exposure_mode, filter, taken_at, notes } = edit;
    const body = clean({ lens_id, aperture, shutter, exposure_comp, focus, exposure_mode, filter, taken_at, notes }, ['lens_id', 'aperture', 'exposure_comp']);
    try { await post(`/api/rolls/${rollId}/exposures`, { ...body, number: frame.number, client_id: edit.client_id || clientId() }); setEdit(null); onChanged(); } catch (e) { setError(e); }
  };
  const remove = async () => { await del(`/api/exposures/${edit.client_id}`); setEdit(null); onChanged(); };
  const open = (e) => { setError(null); setEdit(e); };
  return (
    <div>
      <div className="section-label">Double exposure</div>
      {list.map((e, i) => (
        <div key={e.client_id} className="row spread" style={{ minHeight: 44 }}>
          <span className="small"><strong>Exposure {i + 2}</strong> {exposureLine(e)}{e.notes && <span className="muted"> · {e.notes}</span>}</span>
          <button type="button" className="pill" aria-label={`Edit exposure ${i + 2}`} onClick={() => open({ ...e, focus: focusText(e.focus) })}>Edit</button>
        </div>
      ))}
      <button type="button" className="ghost small" onClick={() => open({ lens_id: frame.lens_id })}><Icon name="plus" size={18} />Add another exposure to this frame</button>
      {edit && (
        <Modal title={`Frame ${frame.number}, exposure ${edit.client_id ? list.findIndex((e) => e.client_id === edit.client_id) + 2 : list.length + 2}`} onClose={() => setEdit(null)}>
          <form className="stack" onSubmit={save}>
            <Fields value={edit} onChange={setEdit} fields={[
              { k: 'lens_id', label: 'Lens', gear: { kind: 'lenses', list: lenses } },
              { k: 'aperture', label: 'Aperture (f/)', type: 'number', step: 'any' },
              { k: 'shutter', label: "Shutter ('1/125', '2', 'B')" },
              { k: 'exposure_comp', label: 'Exposure comp (EV)', type: 'number', step: 'any' },
              FOCUS_FIELD, MODE_FIELD,
              { k: 'filter', label: 'Filters', placeholder: 'e.g. Yellow, ND8' },
              { k: 'taken_at', label: 'Taken at', type: 'datetime-local' },
              { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
            ]} />
            <ErrorBox error={error} />
            <div className="row">
              {edit.client_id && <button type="button" className="danger" onClick={remove}>Delete</button>}
              <button type="submit" className="primary grow">Save exposure</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
