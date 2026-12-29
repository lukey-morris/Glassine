import { useEffect, useRef, useState } from 'react';
import { get, post } from '../api.js';
import { useLoad, Modal, ErrorBox } from '../ui.jsx';
import PlaceInput from '../PlaceInput.jsx';
import GearPicker from '../picker.jsx';
import { useFormats } from '../formats.js';
import { STATUS_LABEL, stockName, todayLocal } from '../format.js';

const desktop = typeof window !== 'undefined' && !!window.glassine?.desktop;
const mb = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/**
 * Bring scans into the library and file them under a roll.
 *  - source: a folder or .zip elsewhere on this computer (copied in), or
 *  - inPlace: a folder already inside the photos folder (linked where it is).
 * rollId: the roll to suggest.
 */
export default function ImportDialog({ source: initialSource, inPlace, rollId, onClose, onDone, onLater, onBulk }) {
  const [source, setSource] = useState(initialSource || '');
  const [typed, setTyped] = useState('');
  const [preview, setPreview] = useState(null);
  const [folder, setFolder] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const here = useRef(true); // false once the dialog is closed; an import that's running carries on
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  useEffect(() => {
    if (!source) return;
    setPreview(null); setError(null);
    post('/api/library/import/preview', { source }).then((p) => { setPreview(p); setFolder(p.folders[0].folder); }, setError);
  }, [source]);

  const choose = async (kind) => { const p = await window.glassine.pickImport(kind); if (p) setSource(p); };
  const title = inPlace != null ? `Add ${inPlace.split('/').pop() || 'folder'} to a roll` : 'Import scans';

  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        {inPlace == null && (
          <div className="card stack">
            <div className="section-label" style={{ margin: 0 }}>1. Scans from the lab</div>
            {!source && <p className="muted small" style={{ margin: 0 }}>Download the lab's scans (a folder, or the .zip from their email), then choose it here{desktop ? ' or drop it on the Rolls page' : ''}. Glassine copies the images into your photos folder and leaves the download as it is.</p>}
            {desktop ? (
              <div className="row">
                <button onClick={() => choose('folder')}>Choose folder</button>
                <button onClick={() => choose('zip')}>Choose .zip</button>
                {onBulk && <button onClick={async () => { const p = await window.glassine.pickImport('folder'); if (p) onBulk(p); }}>Choose a folder of rolls</button>}
              </div>
            ) : (
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input className="mono" placeholder="/Users/you/Downloads/Order 4411.zip" value={typed} onChange={(e) => setTyped(e.target.value)} />
                <button onClick={() => setSource(typed.trim())} disabled={!typed.trim()}>Open</button>
              </div>
            )}
            {source && <div className="mono small">{source}</div>}
            {source && !preview && !error && <p className="muted small">Reading…</p>}
            {preview && (
              preview.folders.length === 1 ? (
                <div className="small">{preview.folders[0].count} images · {preview.folders[0].types.join(', ')} · {mb(preview.folders[0].bytes)}</div>
              ) : (
                <div className="stack small">
                  <div className="muted">This {preview.kind} has images in more than one folder. Import one of them:</div>
                  {preview.folders.map((f) => (
                    <label key={f.folder} className="check">
                      <input type="radio" name="srcfolder" checked={folder === f.folder} onChange={() => setFolder(f.folder)} />
                      <span><span className="mono">{f.folder || '(top level)'}</span> · {f.count} {f.types.join('/')} · {mb(f.bytes)}</span>
                    </label>
                  ))}
                  {onBulk && <div><button type="button" className="small" onClick={() => onBulk(source)}>Import each folder as its own roll</button></div>}
                </div>
              )
            )}
          </div>
        )}
        {(inPlace != null || preview) && (
          <RollChoice key={`${source}/${folder}`} busy={busy} preselect={rollId} name={inPlace ?? `${source}/${folder || ''}`} onSubmit={async (choice) => {
            setBusy(true); setError(null);
            try {
              const body = inPlace != null ? { in_place: inPlace, ...choice } : { source, folder, ...choice };
              const r = await post('/api/library/import', body);
              if (here.current) onDone(r); else onLater?.(r);
            } catch (e) { setError(e); }
            setBusy(false);
          }} step={inPlace == null ? '2. ' : ''} />
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function RollChoice({ onSubmit, busy, step, preselect, name }) {
  const data = useLoad(() => Promise.all([
    get('/api/rolls?status=loaded,exposed,at_lab,developed', { cache: false }), get('/api/stocks'), get('/api/cameras'), get('/api/lenses'),
    get(`/api/library/read-name?path=${encodeURIComponent(name)}`, { cache: false }).catch(() => ({})),
  ]));
  const [mode, setMode] = useState(null);
  const [rollId, setRollId] = useState('');
  const formats = useFormats();
  const [n, setN] = useState({ stock_id: '', format: '35mm', camera_id: '', lens_id: '', loaded_on: '', exposures: '' });
  const [extra, setExtra] = useState({ lab: '', scanned_by: '', location: '' });
  useEffect(() => {
    if (!data.data || mode) return;
    const [rolls, , , , said] = data.data;
    // Rolls at the lab are the likely match: pick the oldest one.
    const atLab = rolls.filter((r) => r.status === 'at_lab').sort((a, b) => String(a.sent_on).localeCompare(String(b.sent_on)));
    const named = rolls.find((r) => r.id === (preselect ?? said.roll_id));
    // A name that gives the film is about a roll of its own, unless one just like it is waiting.
    const guess = named || (said.stock_id
      ? rolls.find((r) => r.stock_id === said.stock_id && (!said.camera_id || r.camera_id === said.camera_id) && r.status !== 'loaded')
      : atLab[0] || rolls[0]);
    setMode(guess ? 'existing' : 'new');
    setN((x) => ({ ...x, stock_id: said.stock_id ?? '', camera_id: said.camera_id ?? '', format: said.format ?? x.format, loaded_on: said.loaded_on ?? '', year: said.year }));
    if (said.lab) setExtra((x) => ({ ...x, lab: said.lab, scanned_by: said.lab }));
    if (guess) { setRollId(String(guess.id)); if (guess.lab) setExtra((x) => ({ ...x, lab: guess.lab, scanned_by: guess.lab !== 'home' ? guess.lab : '' })); }
  }, [data.data, mode]);
  if (data.error) return <ErrorBox error={data.error} />;
  if (!data.data || !mode) return <p className="muted small">Loading…</p>;
  const [rolls, stocks, cameras, lenses, said] = data.data;
  const pickRoll = (id) => {
    setRollId(id);
    const r = rolls.find((x) => String(x.id) === id);
    if (r?.lab) setExtra((x) => ({ ...x, lab: r.lab, scanned_by: x.scanned_by || (r.lab !== 'home' ? r.lab : '') }));
  };
  const ok = mode === 'existing' ? !!rollId : !!n.format;
  const submit = (e) => {
    e.preventDefault();
    const num = (v) => (v === '' ? undefined : Number(v));
    const shared = { lab: extra.lab || undefined, scanned_by: extra.scanned_by || undefined, location: extra.location || undefined, lat: extra.lat, lng: extra.lng };
    if (mode === 'existing') onSubmit({ roll_id: Number(rollId), ...shared });
    else onSubmit({ new_roll: { ...n, stock_id: num(n.stock_id), camera_id: num(n.camera_id), lens_id: num(n.lens_id), exposures: num(n.exposures),
      loaded_on: n.loaded_on || undefined, ...shared }, ...shared });
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <div className="section-label" style={{ margin: 0 }}>{step}Which roll is this?</div>
      <div className="row">
        <label className="check"><input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} disabled={!rolls.length} /> A roll I logged</label>
        <label className="check"><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> A new roll</label>
      </div>
      {mode === 'existing' ? (
        <label>Roll
          <select value={rollId} onChange={(e) => pickRoll(e.target.value)}>
            {rolls.map((r) => <option key={r.id} value={r.id}>{r.code} · {stockName(r)}{r.camera_name ? ` · ${r.camera_name}` : ''} · {STATUS_LABEL[r.status]}</option>)}
          </select>
        </label>
      ) : (
        <div className="form-grid">
          <div>
            <GearPicker label="Film stock" kind="stocks" required list={stocks} value={n.stock_id} onChange={(v) => setN((x) => ({ ...x, stock_id: v }))} />
            {said.stock_text && !said.stock_sure && n.stock_id === (said.stock_id ?? '') && <div className="small check-this">{said.stock_id ? `Check this: “${said.stock_text}” could be another film` : `“${said.stock_text}” isn't in your films`}</div>}
          </div>
          <label>Format
            <select value={n.format} onChange={(e) => setN({ ...n, format: e.target.value })}>
              {formats.map(([f, l]) => <option key={f} value={f}>{l}</option>)}
            </select>
          </label>
          <GearPicker label="Camera" kind="cameras" list={cameras} format={n.format} value={n.camera_id} onChange={(v) => setN((x) => ({ ...x, camera_id: v }))} />
          <GearPicker label="Lens" kind="lenses" list={lenses} value={n.lens_id} onChange={(v) => setN((x) => ({ ...x, lens_id: v }))} />
          <label>Shot around<input type="date" max={todayLocal()} value={n.loaded_on} onChange={(e) => setN({ ...n, loaded_on: e.target.value })} /></label>
          <label>Exposures<input type="number" value={n.exposures} onChange={(e) => setN({ ...n, exposures: e.target.value })} /></label>
        </div>
      )}
      <div className="form-grid">
        <label>Developed by<input value={extra.lab} placeholder="Lab name, or 'home'" onChange={(e) => setExtra({ ...extra, lab: e.target.value })} /></label>
        <label>Scanned by<input value={extra.scanned_by} placeholder="Lab name, or you" onChange={(e) => setExtra({ ...extra, scanned_by: e.target.value })} /></label>
        <PlaceInput label="Location" guess={extra.lat != null ? 'chosen' : 'typed'} value={extra.location} placeholder="Where the roll was shot" onChange={(location, p) => setExtra((x) => ({ ...x, location, lat: p?.lat, lng: p?.lng }))} />
      </div>
      <p className="muted small" style={{ margin: 0 }}>Files are matched to frames in name order and the roll is marked scanned. You can fix the matching later in the roll's Scans tab.</p>
      <button className="primary big" type="submit" disabled={!ok || busy}>{busy ? 'Importing…' : 'Import'}</button>
      {busy && <p className="muted small" style={{ margin: 0 }}>You can close this and carry on. The import keeps going, and the bar at the bottom shows how far it is.</p>}
    </form>
  );
}
