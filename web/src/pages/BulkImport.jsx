import { useState } from 'react';
import { get, post } from '../api.js';
import { useLoad, Modal, ErrorBox, Skeleton, Empty } from '../ui.jsx';
import { plural, month, splitCameraName } from '../format.js';
import GearPicker from '../picker.jsx';
import PlaceInput from '../PlaceInput.jsx';

const keyOf = (i) => i.path ?? i.folder;

/**
 * File many folders at once, one roll each, filled in from their names.
 *  - source: a folder or .zip elsewhere that holds one folder per roll (copied in), or
 *  - nothing: the folders already in the photos folder that aren't in a roll.
 */
export default function BulkImport({ source, folders = [], onClose }) {
  const state = useLoad(() => Promise.all([
    post('/api/library/bulk/preview', source ? { source } : {}), get('/api/stocks'), get('/api/cameras'),
    get('/api/rolls?status=loaded,exposed,at_lab,developed', { cache: false }),
  ]), [source]);
  return (
    <Modal title={source ? 'Import a folder of rolls' : 'Add folders to rolls'} wide onClose={onClose}>
      {state.error ? <ErrorBox error={state.error} /> : !state.data ? <Skeleton />
        : !state.data[0].items.length ? <Empty icon="check">Every folder with images is already in a roll.</Empty>
          : <Rows source={source} folders={folders} data={state.data} onClose={onClose} />}
    </Modal>
  );
}

function Rows({ source, folders, data: [{ items }, stockList, cameraList, rolls], onClose }) {
  const [stocks, setStocks] = useState(stockList);
  const [cameras, setCameras] = useState(cameraList);
  const [rows, setRows] = useState(() => items.map((i) => ({
    ...i, on: !!(i.guess.stock_id || i.guess.roll_id), stock_id: i.guess.stock_id ?? '', camera_id: i.guess.camera_id ?? '', lab: i.guess.lab ?? '', roll_id: i.guess.roll_id ?? '',
  })));
  const [into, setInto] = useState('');
  const [place, setPlace] = useState({ text: '', at: null });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (key, change) => setRows((rs) => rs.map((r) => (keyOf(r) === key ? { ...r, ...change } : r)));
  /** The same words in other folder names mean the same film or camera, unless that was already chosen by hand. */
  const pick = (row, field, text, value) => setRows((rs) => rs.map((r) => {
    if (keyOf(r) === keyOf(row)) return { ...r, [field]: value, [`${field}_set`]: true, ...(field === 'stock_id' && value ? { on: true } : {}) };
    return text && r.guess[text] === row.guess[text] && row.guess[text] && !r[`${field}_set`] ? { ...r, [field]: value, ...(field === 'stock_id' && value ? { on: true } : {}) } : r;
  }));
  const addCamera = async (row) => {
    setError(null);
    try {
      const name = row.guess.camera_text;
      const c = await post('/api/cameras', { name, format: row.guess.format, ...splitCameraName(name) });
      setCameras((l) => [...l, c]);
      pick(row, 'camera_id', 'camera_text', c.id);
    } catch (e) { setError(e); }
  };

  const chosen = rows.filter((r) => r.on);
  const missing = chosen.filter((r) => !r.roll_id && !r.stock_id);
  const twice = chosen.find((r) => r.roll_id && chosen.some((x) => x !== r && String(x.roll_id) === String(r.roll_id)));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await post('/api/library/bulk', {
        source, ...(into ? { into } : {}),
        items: chosen.map((r) => {
          const lab = r.lab.trim() || undefined;
          const camera = cameras.find((c) => String(c.id) === String(r.camera_id));
          return {
            path: r.path, folder: r.folder, name: r.name, images: r.images, lab, scanned_by: lab,
            ...(place.text ? { location: place.text, lat: place.at?.lat, lng: place.at?.lng } : {}),
            ...(r.roll_id ? { roll_id: Number(r.roll_id) } : { new_roll: {
              stock_id: Number(r.stock_id), camera_id: camera?.id, format: r.guess.format === '120' || !camera ? r.guess.format : camera.format, loaded_on: r.guess.loaded_on, year: r.guess.year,
            } }),
          };
        }),
      });
      onClose();
    } catch (err) { setError(err); setBusy(false); }
  };

  return (
    <form className="stack bulk" onSubmit={submit}>
      <p className="muted" style={{ margin: 0 }}>Each folder becomes one roll, filled in from its name. Check the films, then import. {source ? 'The images are copied and the originals are left as they are.' : 'The folders stay where they are and keep their names.'}</p>
      <div className="table-wrap bulk-list">
        <table>
          <thead><tr>
            <th><input type="checkbox" aria-label="Choose all" checked={chosen.length === rows.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length; }} onChange={(e) => setRows(rows.map((r) => ({ ...r, on: e.target.checked })))} /></th>
            <th>Folder</th><th>Film</th><th>Camera</th><th>Developed and scanned by</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const g = r.guess, key = keyOf(r), parent = r.path?.split('/').slice(0, -1).join('/');
              return (
                <tr key={key} className={r.on ? '' : 'off'}>
                  <td><input type="checkbox" aria-label={`Import ${r.name}`} checked={r.on} onChange={(e) => set(key, { on: e.target.checked })} /></td>
                  <td>
                    <strong>{r.name}</strong>
                    <div className="muted small">{[parent, plural(r.images, 'image'), r.others ? `from ${r.folder.split('/').pop()}` : '', g.loaded_on && `shot ${month(g.loaded_on)}`].filter(Boolean).join(' · ')}</div>
                    {rolls.length > 0 && (
                      <select className="pill-select small" aria-label={`Roll for ${r.name}`} value={r.roll_id} onChange={(e) => set(key, { roll_id: e.target.value, on: true })}>
                        <option value="">New roll</option>
                        {rolls.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.stock_name}</option>)}
                      </select>
                    )}
                  </td>
                  {r.roll_id ? <td colSpan="2" className="muted">Uses the film and camera you logged</td> : (
                    <>
                      <td>
                        <GearPicker kind="stocks" label="" list={stocks} onAdded={(s) => setStocks((l) => [...l, s])} value={r.stock_id} empty="Choose the film" onChange={(v) => pick(r, 'stock_id', 'stock_text', v)} />
                        {g.stock_text && !r.stock_id && <div className="small bad">“{g.stock_text}” isn't in your films</div>}
                        {g.stock_id && !g.stock_sure && !r.stock_id_set && r.stock_id === g.stock_id && <div className="small check-this">Check this: “{g.stock_text}” could be another film</div>}
                      </td>
                      <td>
                        <GearPicker kind="cameras" label="" list={cameras} onAdded={(c) => setCameras((l) => [...l, c])} format={g.format} value={r.camera_id} empty="No camera" onChange={(v) => pick(r, 'camera_id', 'camera_text', v)} />
                        {g.camera_text && !r.camera_id && <button type="button" className="linkish small" onClick={() => addCamera(r)}>Add “{g.camera_text}”</button>}
                      </td>
                    </>
                  )}
                  <td><input aria-label={`Lab for ${r.name}`} value={r.lab} placeholder="Lab name, or 'home'" onChange={(e) => set(key, { lab: e.target.value })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="form-grid">
        <PlaceInput label="Location for all of them (optional)" guess={place.at ? 'chosen' : 'typed'} value={place.text} onChange={(text, at) => setPlace({ text, at })} />
        {source && (
          <label>Copy them into
            <select value={into} onChange={(e) => setInto(e.target.value)}>
              <option value="">A folder for each year</option>
              {folders.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        )}
      </div>
      <ErrorBox error={error} />
      {twice && <div className="small bad">Two folders are set to the same roll. Choose a different one for {twice.name}.</div>}
      <button className="primary big" disabled={busy || !chosen.length || missing.length > 0 || !!twice}>
        {missing.length ? `Choose the film for ${plural(missing.length, 'folder')}` : busy ? 'Starting…' : `Import ${plural(chosen.length, 'folder')}`}
      </button>
    </form>
  );
}
