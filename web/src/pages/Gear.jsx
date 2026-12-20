import { useState } from 'react';
import { get, post, patch, del } from '../api.js';
import { useLoad, Loading, Modal, Fields, ErrorBox, clean } from '../ui.jsx';
import { FORMATS, FORMAT_LABEL, TYPE_LABEL, PROCESSES, currency } from '../format.js';

const TABS = { cameras: 'Cameras', lenses: 'Lenses', stocks: 'Film stocks', settings: 'Settings' };

export default function Gear({ tab = 'cameras' }) {
  const lenses = useLoad(() => get('/api/lenses'));
  return (
    <div>
      <h1>Gear</h1>
      <div className="tabs">
        {Object.entries(TABS).map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => { location.hash = `/gear?tab=${k}`; }}>{l}</button>
        ))}
      </div>
      {tab === 'cameras' && <Resource key="cameras" name="cameras" single="camera" numeric={['default_lens_id']}
        fields={[
          { k: 'name', label: 'Name (display)', required: true },
          { k: 'format', label: 'Format', required: true, options: FORMATS.map((f) => [f, FORMAT_LABEL[f]]) },
          { k: 'make', label: 'EXIF Make' },
          { k: 'model', label: 'EXIF Model' },
          { k: 'default_lens_id', label: 'Default lens', options: (lenses.data || []).map((l) => [l.id, l.name]) },
          { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
        ]}
        columns={[['name', 'Name'], ['make', 'Make'], ['model', 'Model'], ['format', 'Format', (v) => FORMAT_LABEL[v]],
          ['default_lens_id', 'Default lens', (v) => lenses.data?.find((l) => l.id === v)?.name]]}
        hint="Make and Model are written to the scans' EXIF, so use what Lightroom should show (e.g. Make “Nikon”, Model “FM2”)." />}
      {tab === 'lenses' && <Resource key="lenses" name="lenses" single="lens" numeric={['focal_mm', 'max_aperture']} onChange={lenses.reload}
        fields={[
          { k: 'name', label: 'Name (EXIF LensModel)', required: true, wide: true },
          { k: 'mount', label: 'Mount' },
          { k: 'focal_mm', label: 'Focal length (mm)', type: 'number', step: 'any' },
          { k: 'max_aperture', label: 'Max aperture (f/)', type: 'number', step: 'any' },
        ]}
        columns={[['name', 'Name'], ['mount', 'Mount'], ['focal_mm', 'mm'], ['max_aperture', 'Max f/']]} />}
      {tab === 'stocks' && <Resource key="stocks" name="stocks" single="film stock" numeric={['box_iso']}
        fields={[
          { k: 'manufacturer', label: 'Manufacturer', required: true },
          { k: 'name', label: 'Name', required: true },
          { k: 'box_iso', label: 'Box ISO', type: 'number', required: true },
          { k: 'type', label: 'Type', required: true, options: Object.entries(TYPE_LABEL) },
          { k: 'process', label: 'Process', required: true, options: PROCESSES },
          { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
        ]}
        columns={[['manufacturer', 'Make'], ['name', 'Name'], ['box_iso', 'ISO'], ['type', 'Type', (v) => TYPE_LABEL[v]], ['process', 'Process']]} />}
      {tab === 'settings' && <Settings />}
    </div>
  );
}

function Resource({ name, single, fields, columns, numeric, hint, onChange }) {
  const state = useLoad(() => get(`/api/${name}`), [name]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setError(null);
    const body = clean(Object.fromEntries(fields.map((f) => [f.k, editing[f.k]])), numeric);
    try {
      if (editing.id) await patch(`/api/${name}/${editing.id}`, body);
      else await post(`/api/${name}`, body);
      setEditing(null); state.reload(); onChange?.();
    } catch (err) { setError(err); }
  };
  const remove = async () => {
    try { await del(`/api/${name}/${editing.id}`); setEditing(null); state.reload(); onChange?.(); }
    catch (err) { setError(err); }
  };
  return (
    <div className="stack">
      <div className="row spread">
        {hint ? <p className="muted small" style={{ margin: 0, maxWidth: 600 }}>{hint}</p> : <span />}
        <button className="primary" onClick={() => { setError(null); setEditing({}); }}>+ Add {single}</button>
      </div>
      <Loading state={state}>
        {(rows) => rows.length === 0 ? <p className="muted">None yet.</p> : (
          <div className="card table-wrap">
            <table>
              <thead><tr>{columns.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="click" onClick={() => { setError(null); setEditing(r); }}>
                    {columns.map(([k, , fmt]) => <td key={k}>{fmt ? fmt(r[k]) : r[k]}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loading>
      {editing && (
        <Modal title={editing.id ? `Edit ${single}` : `Add ${single}`} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="stack">
            <Fields fields={fields} value={editing} onChange={setEditing} />
            <ErrorBox error={error} />
            <div className="row">
              {editing.id && <button type="button" className="danger" onClick={remove}>Delete</button>}
              <button type="submit" className="primary grow">Save</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Settings() {
  const [cur, setCur] = useState(currency());
  return (
    <div className="card stack" style={{ maxWidth: 420 }}>
      <label>Currency (ISO code)
        <input value={cur} maxLength={3} onChange={(e) => setCur(e.target.value.toUpperCase())}
          onBlur={() => { if (/^[A-Z]{3}$/.test(cur)) localStorage.setItem('currency', cur); }} />
      </label>
      <p className="muted small" style={{ margin: 0 }}>Used to show prices on this device.</p>
    </div>
  );
}
