import { useState } from 'react';
import { get, post, patch, del } from '../api.js';
import { useLoad, Loading, Modal, Fields, ErrorBox, PageHead, Empty, clean } from '../ui.jsx';
import { FilmName } from '../canister.jsx';
import { matches } from '../picker.jsx';
import { notify } from '../toast.jsx';
import { useFormats, loadFormats } from '../formats.js';
import { RecipeDialog, recipeStart } from '../ScanSetup.jsx';
import { formatLabel, TYPE_LABEL, PROCESSES, lensSpec, splitCameraName } from '../format.js';

const LOG_MODE = { frames: 'Log each frame', roll_only: 'Whole roll only' };
const TABS = { cameras: 'Cameras', lenses: 'Lenses', stocks: 'Film stocks', formats: 'Film formats', recipes: 'Scan recipes' };

export default function Gear({ tab = 'cameras' }) {
  const lenses = useLoad(() => get('/api/lenses'));
  const formats = useFormats();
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
          { k: 'format', label: 'Format', required: true, options: formats, hint: 'Something else? Add it under Film formats' },
          { k: 'make', label: 'Make', placeholder: 'e.g. Leica', hint: 'Written to the scans as the camera make' },
          { k: 'model', label: 'Model', placeholder: 'e.g. M4', hint: 'Written to the scans as the camera model' },
          { k: 'default_lens_id', label: 'Default lens', gear: { kind: 'lenses', list: lenses.data || [], onAdded: lenses.reload } },
          { k: 'log_mode', label: 'Logging', required: true, options: Object.entries(LOG_MODE), hint: 'Used for each roll you load into it' },
          { k: 'serial', label: 'Serial number', hint: 'Written to the scans if you enter one' },
          { k: 'backs', label: 'Takes film backs', type: 'checkbox', hint: 'Lets you load more than one roll at a time.' },
          { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
        ]}
        archivable
        columns={[['name', 'Name'], ['serial', 'Serial number', mono],
          ['make', 'Make', (v, r) => v || <span className="muted" title="From the name">{splitCameraName(r.name).make}</span>],
          ['model', 'Model', (v, r) => v || <span className="muted" title="From the name">{splitCameraName(r.name).model}</span>],
          ['format', 'Format', (v) => formatLabel(v)],
          ['default_lens_id', 'Default lens', (v) => <LensCell lens={lenses.data?.find((l) => l.id === v)} />]]}
        transform={autoMakeModel}
        hint="Make and Model are written into your scans, so Lightroom shows e.g. Make “Leica”, Model “M4”. They fill in from the name; change them if needed." />}
      {tab === 'lenses' && <Resource key="lenses" name="lenses" single="lens" numeric={['focal_mm', 'max_aperture']} onChange={lenses.reload}
        fields={[
          { k: 'name', label: 'Name (EXIF LensModel)', required: true, wide: true },
          { k: 'make', label: 'Make', placeholder: 'e.g. Zeiss', hint: 'Written to the scans as the lens make' },
          { k: 'mount', label: 'Mount' },
          { k: 'focal_mm', label: 'Focal length (mm)', type: 'number', step: 'any' },
          { k: 'max_aperture', label: 'Max aperture (f/)', type: 'number', step: 'any' },
          { k: 'apertures', label: 'Its own aperture stops', placeholder: 'e.g. 2, 2.9, 4.5, 6.3, 9', hint: 'Only for a lens with unusual stops. These replace the standard ones when you log.', wide: true },
          { k: 'serial', label: 'Serial number', hint: 'Written to the scans if you enter one' },
        ]}
        archivable
        columns={[['name', 'Name'], ['make', 'Make'], ['serial', 'Serial number', mono], ['mount', 'Mount'], ['focal_mm', 'mm'], ['max_aperture', 'Max f/']]} />}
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
        columns={[['name', 'Film', (v, r) => <FilmName film={r} size={40}><strong>{r.manufacturer} {v}</strong></FilmName>], ['box_iso', 'ISO'], ['type', 'Type', (v) => TYPE_LABEL[v]], ['process', 'Process']]} />}
      {tab === 'formats' && <Resource key="formats" name="formats" single="format" numeric={['width_mm', 'height_mm', 'exposures']} onChange={loadFormats}
        fields={[
          { k: 'name', label: 'Name', required: true, placeholder: 'e.g. Minox' },
          { k: 'exposures', label: 'Usual exposures', type: 'number' },
          { k: 'width_mm', label: 'Frame width (mm)', type: 'number', step: 'any' },
          { k: 'height_mm', label: 'Frame height (mm)', type: 'number', step: 'any' },
        ]}
        columns={[['name', 'Name'], ['width_mm', 'Frame', (v, r) => v && r.height_mm && `${v} × ${r.height_mm} mm`], ['exposures', 'Exposures']]}
        hint="35mm, 120, sheet and half frame are built in. Add anything else you shoot, like Minox or 110, and it appears wherever you choose a format." />}
      {tab === 'recipes' && <Recipes />}
    </div>
  );
}

/** Saved scanning settings, the last used first. */
function Recipes() {
  const state = useLoad(() => get('/api/recipes', { cache: false }));
  const [edit, setEdit] = useState(null);
  const remove = async (r) => {
    await del(`/api/recipes/${r.id}`);
    state.reload();
    notify(`${r.name} deleted. Rolls scanned with it keep their settings.`);
  };
  return (
    <div className="stack">
      <div className="row spread">
        <p className="muted small" style={{ margin: 0, maxWidth: 600 }}>Save the light levels and camera settings that worked for a film. Glassine suggests them the next time you scan it, keeps them with the roll and writes them into the scans.</p>
        <button className="primary" onClick={() => setEdit(recipeStart(state.data || []))}>Add recipe</button>
      </div>
      <Loading state={state}>
        {(list) => (list.length === 0 ? <div className="card"><Empty icon="camera" action={<button onClick={() => setEdit({})}>Add recipe</button>}>No scan recipes yet.</Empty></div> : (
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Film</th><th>Light</th><th>Camera and lens</th><th>Exposure</th><th>Rolls</th><th /></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="click" onClick={() => setEdit(r)}>
                    <td><strong>{r.name}</strong>{r.notes && <div className="muted small">{r.notes}</div>}</td>
                    <td>{r.film || <span className="muted">Any film</span>}</td>
                    <td className="small">{['red', 'green', 'blue', 'white'].filter((k) => r[k] != null).map((k) => <span key={k} className="nowrap" style={{ marginRight: 8 }}>{k[0].toUpperCase()} {r[k]}</span>)}</td>
                    <td className="small">{[r.camera, r.lens].filter(Boolean).join(', ')}</td>
                    <td className="small nowrap">{[r.aperture && `f/${r.aperture}`, r.shutter, r.iso && `ISO ${r.iso}`].filter(Boolean).join(' · ')}</td>
                    <td>{r.rolls || ''}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <button className="pill" aria-label={`Edit ${r.name}`} onClick={() => setEdit(r)}>Edit</button>{' '}
                      <button className="ghost pill danger" aria-label={`Delete ${r.name}`} onClick={() => remove(r)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Loading>
      {edit && <RecipeDialog recipe={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); state.reload(); }} />}
    </div>
  );
}

const LensCell = ({ lens }) => (lens ? <>{lens.name}{lensSpec(lens) && <div className="muted small">{lensSpec(lens)}</div>}</> : null);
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
        <button className="primary" onClick={() => open({})}>Add {single}</button>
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
