import { useState } from 'react';
import { get, post, patch, del } from '../api.js';
import { useLoad, Loading, Modal, Fields, ErrorBox, PageHead, Empty, clean } from '../ui.jsx';
import Icon from '../icons.jsx';
import { matches } from '../picker.jsx';
import { notify } from '../toast.jsx';
import { FORMATS, FORMAT_LABEL, TYPE_LABEL, PROCESSES, splitCameraName } from '../format.js';

const LOG_MODE = { frames: 'Log each frame', roll_only: 'Whole roll only' };
const TABS = { cameras: 'Cameras', lenses: 'Lenses', stocks: 'Film stocks' };

export default function Gear({ tab = 'cameras' }) {
  const lenses = useLoad(() => get('/api/lenses'));
  return (
    <div className="page">
      <PageHead title="Gear" />
      <div className="tabs">
        {Object.entries(TABS).map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => { location.hash = `/gear?tab=${k}`; }}>{l}</button>
        ))}
      </div>
      {tab === 'cameras' && <Resource key="cameras" name="cameras" single="camera" numeric={['default_lens_id']}
        fields={[
          { k: 'name', label: 'Name', required: true, placeholder: 'e.g. Leica M4' },
          { k: 'format', label: 'Format', required: true, options: FORMATS.map((f) => [f, FORMAT_LABEL[f]]) },
          { k: 'make', label: 'Make', placeholder: 'e.g. Leica', hint: 'Written to the scans as the camera make' },
          { k: 'model', label: 'Model', placeholder: 'e.g. M4', hint: 'Written to the scans as the camera model' },
          { k: 'default_lens_id', label: 'Default lens', gear: { kind: 'lenses', list: lenses.data || [], onAdded: lenses.reload } },
          { k: 'log_mode', label: 'Logging', required: true, options: Object.entries(LOG_MODE), hint: 'Used for each roll you load into it' },
          { k: 'serial', label: 'Serial number' },
          { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
        ]}
        archivable
        columns={[['name', 'Name'], ['serial', 'Serial number', mono],
          ['make', 'Make', (v, r) => v || <span className="muted" title="From the name">{splitCameraName(r.name).make}</span>],
          ['model', 'Model', (v, r) => v || <span className="muted" title="From the name">{splitCameraName(r.name).model}</span>],
          ['format', 'Format', (v) => FORMAT_LABEL[v]],
          ['default_lens_id', 'Default lens', (v) => lenses.data?.find((l) => l.id === v)?.name]]}
        transform={autoMakeModel}
        hint="Make and Model are written into your scans, so Lightroom shows e.g. Make “Leica”, Model “M4”. They fill in from the name; change them if needed." />}
      {tab === 'lenses' && <Resource key="lenses" name="lenses" single="lens" numeric={['focal_mm', 'max_aperture']} onChange={lenses.reload}
        fields={[
          { k: 'name', label: 'Name (EXIF LensModel)', required: true, wide: true },
          { k: 'mount', label: 'Mount' },
          { k: 'focal_mm', label: 'Focal length (mm)', type: 'number', step: 'any' },
          { k: 'max_aperture', label: 'Max aperture (f/)', type: 'number', step: 'any' },
          { k: 'serial', label: 'Serial number' },
        ]}
        archivable
        columns={[['name', 'Name'], ['serial', 'Serial number', mono], ['mount', 'Mount'], ['focal_mm', 'mm'], ['max_aperture', 'Max f/']]} />}
      {tab === 'stocks' && <Resource key="stocks" name="stocks" single="film stock" numeric={['box_iso', 'low_at']}
        fields={[
          { k: 'manufacturer', label: 'Manufacturer', required: true },
          { k: 'name', label: 'Name', required: true },
          { k: 'box_iso', label: 'Box ISO', type: 'number', required: true },
          { k: 'type', label: 'Type', required: true, options: Object.entries(TYPE_LABEL) },
          { k: 'process', label: 'Process', required: true, options: PROCESSES },
          { k: 'low_at', label: 'Remind me when this many are left', type: 'number', placeholder: 'General setting', hint: '0 turns the reminder off for this film' },
          { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
        ]}
        columns={[['manufacturer', 'Make'], ['name', 'Name'], ['box_iso', 'ISO'], ['type', 'Type', (v) => TYPE_LABEL[v]], ['process', 'Process']]} />}
    </div>
  );
}

const mono = (v) => v && <span className="mono">{v}</span>;

// Keep Make/Model following the name until the user types their own.
function autoMakeModel(prev, next) {
  if (next.name === prev.name) return next;
  const before = splitCameraName(prev.name || ''), after = splitCameraName(next.name || '');
  const out = { ...next };
  if (!prev.make || prev.make === before.make) out.make = after.make;
  if (!prev.model || prev.model === before.model) out.model = after.model;
  return out;
}

function Resource({ name, single, fields, columns, numeric, hint, onChange, transform, archivable }) {
  const state = useLoad(() => get(`/api/${name}`), [name]);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState(null);
  const [find, setFind] = useState('');
  const [showOld, setOld] = useState(false);
  const open = (r) => { setError(null); setEditing(transform ? transform({ ...r, name: '' }, r) : r); };
  const setForm = (next) => setEditing((prev) => (transform ? transform(prev, next) : next));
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
  const remove = async (row) => {
    setError(null);
    try { await del(`/api/${name}/${row.id}`); setEditing(null); setDeleting(null); state.reload(); onChange?.(); }
    catch (err) { setError(err); }
  };
  const archive = async (row, archived) => {
    try {
      await patch(`/api/${name}/${row.id}`, { archived });
      notify(`${label(row)} ${archived ? 'archived' : 'is back in your gear'}`, archived ? () => archive(row, 0) : undefined);
      state.reload(); onChange?.();
    } catch (err) { notify(err.message); }
  };
  const label = (r) => r.name ? (r.manufacturer ? `${r.manufacturer} ${r.name}` : r.name) : single;
  return (
    <div className="stack">
      <div className="row spread">
        {hint ? <p className="muted small" style={{ margin: 0, maxWidth: 600 }}>{hint}</p> : <span />}
        <div className="row">
        {state.data?.length > 20 && <input type="search" aria-label={`Find a ${single}`} placeholder={`Find a ${single}…`} style={{ width: 240 }} value={find} onChange={(e) => setFind(e.target.value)} />}
        <button className="primary" onClick={() => open({})}><Icon name="plus" size={18} />Add {single}</button>
        </div>
      </div>
      <Loading state={state}>
        {(all) => {
          const archived = all.filter((r) => r.archived).length;
          const old = showOld && archived > 0; // bringing the last one back returns to the main list
          const rows = all.filter((r) => !!r.archived === old);
          const shown = rows.filter((r) => matches(label(r), find));
          return (<>
            {archived > 0 && (
              <div className="seg" role="group" aria-label="Show">
                <button className={old ? '' : 'on'} aria-pressed={!old} onClick={() => setOld(false)}>In use</button>
                <button className={old ? 'on' : ''} aria-pressed={old} onClick={() => setOld(true)}>Archived ({archived})</button>
              </div>
            )}
            {rows.length === 0 && archived > 0 ? <div className="card"><Empty icon={name === 'cameras' ? 'camera' : 'lens'}>Every {single} is archived.</Empty></div> : rows.length === 0 ? <div className="card"><Empty icon={name === 'cameras' ? 'camera' : name === 'lenses' ? 'lens' : 'film'} action={<button onClick={() => open({})}>Add {single}</button>}>Nothing here yet.</Empty></div> : (
          <div className="card table-wrap">
            <table>
              <thead><tr>{columns.map(([k, l]) => <th key={k}>{l}</th>)}<th /></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={`click${r.archived ? ' muted' : ''}`} onClick={() => open(r)}>
                    {columns.map(([k, , fmt]) => <td key={k}>{fmt ? fmt(r[k], r) : r[k]}</td>)}
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <button className="pill" aria-label={`Edit ${label(r)}`} onClick={() => open(r)}>Edit</button>{' '}
                      {archivable
                        ? <button className="ghost pill" aria-label={`${r.archived ? 'Unarchive' : 'Archive'} ${label(r)}`} onClick={() => archive(r, r.archived ? 0 : 1)}>{r.archived ? 'Unarchive' : 'Archive'}</button>
                        : <button className="ghost pill danger" aria-label={`Delete ${label(r)}`} onClick={() => { setError(null); setDeleting(r); }}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}</>);
        }}
      </Loading>
      {editing && (
        <Modal title={editing.id ? `Edit ${single}` : `Add ${single}`} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="stack">
            <Fields fields={fields} value={editing} onChange={setForm} />
            <ErrorBox error={error} />
            <div className="row">
              {editing.id && <button type="button" className="danger" onClick={() => setDeleting(editing)}>Delete</button>}
              <button type="submit" className="primary grow">Save</button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <Modal title={`Delete ${label(deleting)}?`} onClose={() => setDeleting(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>This removes it from Glassine. If any rolls or frames still use it, Glassine will refuse and tell you.{archivable && ' To keep it on old rolls but out of your lists, archive it instead.'}</p>
            <ErrorBox error={error} />
            <div className="row">
              <button onClick={() => setDeleting(null)}>Cancel</button>
              <button className="danger grow" onClick={() => remove(deleting)}>Delete</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
