import { useState } from 'react';
import { get, post, put, patch, del, enqueue, clientId } from '../api.js';
import { useLoad, Loading, Modal, Fields, ErrorBox, StatusBadge, ExpiryBadge, clean } from '../ui.jsx';
import { STATUSES, STATUS_LABEL, FORMATS, FORMAT_LABEL, TYPE_LABEL, stockName, isoLabel, money, toCents, fromCents, todayLocal, nowLocal, dateTime, filedAt, isAssumed } from '../format.js';
import { go } from '../router.js';
import ReferencePhoto from '../ReferencePhoto.jsx';
import ScanIngest from './ScanIngest.jsx';
import ExifWrite from './ExifWrite.jsx';
import GearPicker from '../picker.jsx';
import BulkEdit from '../BulkEdit.jsx';
import { MoveRollDialog } from './Cameras.jsx';
import { Settings as Exposure } from './Logger.jsx';
import { ExportSheet } from './Print.jsx';
import { Stars } from '../rating.jsx';

const TABS = { sheet: 'Contact sheet', frames: 'Frames', scans: 'Scans', metadata: 'Metadata', details: 'Details', history: 'History' };

export default function Roll({ id, tab }) {
  const state = useLoad(() => get(`/api/rolls/${id}`), [id]);
  return (
    <Loading state={state}>
      {(roll) => <RollView roll={roll} tab={tab || (roll.scans.length ? 'sheet' : 'frames')} reload={state.reload} />}
    </Loading>
  );
}

function RollView({ roll, tab, reload }) {
  const [stepTo, setStepTo] = useState(null);
  const [moving, setMoving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const setTab = (t) => { location.hash = `/rolls/${roll.id}?tab=${t}`; };
  const idx = STATUSES.indexOf(roll.status);
  return (
    <div>
      <div className="row spread">
        <div>
          <div className="muted small"><span className="mono">{roll.code || 'No code yet'}</span> · {FORMAT_LABEL[roll.format]}{roll.exposures ? ` · ${roll.exposures} exp` : ''}</div>
          <h1 style={{ margin: 0 }}>{stockName(roll)}</h1>
          <div className="muted small">
            {TYPE_LABEL[roll.stock_type]}{roll.stock_process !== 'BW' ? ` · ${roll.stock_process}` : ''} · {isoLabel(roll)}
            {(roll.camera_names || roll.camera_name) && <> · {roll.camera_names || roll.camera_name}{roll.status === 'loaded' && !roll.camera_id ? ' (taken out)' : ''}</>}
            {roll.lens_name && <> · {roll.lens_name}</>}
            {roll.location && <> · {roll.location}</>}
            {roll.lab && <> · developed by {roll.lab}</>}
            {roll.scanned_by && <> · scanned by {roll.scanned_by}</>}
          </div>
          {(filedAt(roll) || roll.binder_note) && <div className="small" style={{ marginTop: '.2rem' }}>🗂 Negatives: <strong>{filedAt(roll)}</strong>{roll.binder_note && ` ${roll.binder_note}`}</div>}
        </div>
        <div className="row">
          <StatusBadge status={roll.status} />
          {roll.expiry_state && roll.expiry_state !== 'ok' && <ExpiryBadge state={roll.expiry_state} date={roll.expires_on} />}
          {roll.cost_cents != null && <span className="badge" title="Stock + development">{money(roll.cost_cents)}{roll.cost_per_frame_cents != null ? ` · ${money(roll.cost_per_frame_cents)}/frame` : ''}</span>}
        </div>
      </div>

      <div className="lifecycle">
        {STATUSES.map((s, i) => {
          const skipped = s === 'at_lab' && i < idx && !roll.sent_on;
          return <span key={s} className={i === idx ? 'now' : i < idx && !skipped ? 'done' : ''}>{skipped ? 'No lab' : STATUS_LABEL[s]}</span>;
        })}
      </div>
      <div className="row">
        {roll.status === 'loaded' && roll.log_mode !== 'roll_only' && <button className="primary" onClick={() => go(`/log/${roll.id}`)}>Log frames</button>}
        {roll.status === 'loaded' && <button onClick={() => setMoving(true)}>{roll.camera_id ? 'Move to another camera…' : 'Load again…'}</button>}
        {roll.next_statuses.map((s) => (
          <button key={s} onClick={() => setStepTo(s)}>
            {s === 'loaded' ? 'Load into camera' : s === 'developed' && roll.status === 'exposed' ? 'Developed (home)' : s === 'at_lab' ? 'Sent to lab' : `Mark ${STATUS_LABEL[s].toLowerCase()}`}
          </button>
        ))}
        {roll.status !== 'in_stock' && <button onClick={() => setExporting(true)}>Export contact sheet…</button>}
        {roll.code && <a className="btn" href={`#/labels?ids=${roll.id}`}>Sleeve label…</a>}
      </div>

      <div className="tabs">
        {Object.entries(TABS).map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'sheet' && <ContactSheet roll={roll} />}
      {tab === 'frames' && <Frames roll={roll} reload={reload} />}
      {tab === 'scans' && <ScanIngest roll={roll} onDone={() => { reload(); setTab('metadata'); }} onRenamed={reload} />}
      {tab === 'metadata' && <ExifWrite roll={roll} onDone={reload} />}
      {tab === 'details' && <Details roll={roll} reload={reload} />}
      {tab === 'history' && <History roll={roll} />}

      {moving && <MoveRollDialog roll={roll} onClose={() => setMoving(false)} onDone={() => { setMoving(false); reload(); }} />}
      {exporting && <ExportSheet roll={roll} onClose={() => setExporting(false)} />}
      {stepTo === 'loaded' && <LoadDialog roll={roll} onClose={() => setStepTo(null)} onDone={() => { setStepTo(null); reload(); }} />}
      {stepTo && stepTo !== 'loaded' && <StepDialog roll={roll} to={stepTo} onClose={() => setStepTo(null)} onDone={() => { setStepTo(null); reload(); }} />}
    </div>
  );
}

function StepDialog({ roll, to, onClose, onDone }) {
  const datetime = to === 'exposed';
  const [v, setV] = useState({
    date: datetime ? nowLocal().slice(0, 16) : todayLocal(),
    lab: roll.lab || (to === 'developed' && roll.status === 'exposed' ? 'home' : ''),
    dev_notes: roll.dev_notes || '', dev_cost: fromCents(roll.dev_cost_cents), scan_setup: roll.scan_setup || '', scanned_by: roll.scanned_by || '', binder: roll.binder || '', binder_page: roll.binder_page || '', note: '',
  });
  const [error, setError] = useState(null);
  const fields = [{ k: 'date', label: 'Date', type: datetime ? 'datetime-local' : 'date' }];
  if (to === 'at_lab' || to === 'developed') fields.push({ k: 'lab', label: "Developed by (lab, or 'home')" }, { k: 'dev_cost', label: 'Dev cost', type: 'number', step: '0.01' });
  if (to === 'developed') fields.push({ k: 'dev_notes', label: 'Dev notes (developer, dilution, time, temp)', type: 'textarea', wide: true });
  if (to === 'scanned') fields.push({ k: 'scanned_by', label: 'Scanned by' }, { k: 'scan_setup', label: 'Scan setup' });
  const filing = to === 'developed' || to === 'scanned';
  if (filing) fields.push({ k: 'binder', label: 'Negatives: binder' }, { k: 'binder_page', label: 'Negatives: page' });
  fields.push({ k: 'note', label: 'Note for history', wide: true });
  const submit = async (e) => {
    e.preventDefault();
    const body = { to, date: v.date || null, note: v.note || null };
    if (fields.find((f) => f.k === 'lab')) { body.lab = v.lab || null; body.dev_cost_cents = toCents(v.dev_cost); }
    if (to === 'developed') body.dev_notes = v.dev_notes || null;
    if (to === 'scanned') { body.scan_setup = v.scan_setup || null; body.scanned_by = v.scanned_by || null; }
    try { await enqueue('POST', `/api/rolls/${roll.id}/status`, body, { wait: true });
      if (filing && (v.binder !== (roll.binder || '') || v.binder_page !== (roll.binder_page || ''))) await patch(`/api/rolls/${roll.id}`, { binder: v.binder || null, binder_page: v.binder_page || null });
      onDone(); }
    catch (err) { setError(err); }
  };
  return (
    <Modal title={`${STATUS_LABEL[to]}: ${roll.code || stockName(roll)}`} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <Fields fields={fields} value={v} onChange={setV} />
        <ErrorBox error={error} />
        <button className="primary big" type="submit">Mark {STATUS_LABEL[to].toLowerCase()}</button>
      </form>
    </Modal>
  );
}

function LoadDialog({ roll, onClose, onDone }) {
  const cams = useLoad(() => get('/api/cameras/loaded'));
  const check = useLoad(() => get(`/api/rolls/${roll.id}/load-check`), [roll.id]);
  const [cam, setCam] = useState('');
  const [iso, setIso] = useState(null);
  const [error, setError] = useState(null);
  const isoVal = iso ?? String(check.data?.suggested_iso ?? roll.box_iso);
  const load = async (e) => {
    e.preventDefault();
    try { await post(`/api/rolls/${roll.id}/load`, { camera_id: Number(cam), shot_iso: Number(isoVal) }); onDone(); }
    catch (e) { setError(e); }
  };
  return (
    <Modal title="Load into camera" onClose={onClose}>
      <Loading state={cams}>
        {(list) => {
          const fits = list.filter((c) => c.format === roll.format);
          return (
            <form className="stack" onSubmit={load}>
              <GearPicker label={`Camera (${FORMAT_LABEL[roll.format]})`} kind="cameras" required list={fits} format={roll.format} fixedFormat
                disabled={(c) => c.roll && `has ${c.roll.code}`} value={cam} onChange={setCam} />
              {check.data?.expired && (
                <div className="notice">
                  Expired {check.data.expired.years_past} years ago. Rule of thumb: overexpose about 1 stop per decade
                  (≈{check.data.expired.stops.toFixed(1)} stops here), so ISO {check.data.expired.suggested_iso} is pre-filled. Storage matters, so adjust to taste.
                </div>
              )}
              <label>Shoot at ISO<input type="number" value={isoVal} onChange={(e) => setIso(e.target.value)} /></label>
              <ErrorBox error={error} />
              <button className="primary big" type="submit">Load roll</button>
            </form>
          );
        }}
      </Loading>
    </Modal>
  );
}

function ContactSheet({ roll }) {
  const [open, setOpen] = useState(null);
  const frames = new Map(roll.frames.map((f) => [f.id, f]));
  if (!roll.scans.length) return <p className="muted">No scans yet. Use the <a href={`#/rolls/${roll.id}?tab=scans`}>Scans</a> tab to link the folder.</p>;
  return (
    <>
      {roll.folder && <p className="small" style={{ marginTop: 0 }}><a href={`#/library?path=${encodeURIComponent(roll.folder)}`}>Open in Library</a> <span className="muted">to edit camera, lens and location per frame</span></p>}
      <div className="sheet">
        {roll.scans.map((s) => {
          const f = frames.get(s.frame_id);
          return (
            <figure key={s.id} onClick={() => setOpen(s)} style={{ cursor: 'zoom-in' }}>
              <img loading="lazy" src={`/api/files/${s.id}/preview`} alt={s.path} />
              <figcaption>
                <div className="row spread"><span><strong>#{f?.number ?? '?'}</strong> <Stars value={f?.rating} />{f?.flag === 1 && ' ⚑'}</span>
                  <span className="muted">{s.kind !== 'final' && s.kind.replace('_', ' ')} {s.exif_written_at ? '✓ EXIF' : ''}</span></div>
                <FrameLine f={f} />
              </figcaption>
            </figure>
          );
        })}
      </div>
      {open && <ScanModal roll={roll} scan={open} frame={frames.get(open.frame_id)} onClose={() => setOpen(null)} />}
    </>
  );
}

const FrameLine = ({ f }) => (f ? (
  <div className="muted">
    {(f.aperture || f.shutter || f.lens_name) && <Exposure f={f} lensName={f.lens_name} />}
    {f.exposure_comp ? ` · ${f.exposure_comp > 0 ? '+' : ''}${f.exposure_comp} EV` : null}{f.filter ? ` · ${f.filter}` : ''}
    {f.taken_at && <div>{dateTime(f.taken_at)}</div>}
    {f.notes && <div style={{ color: 'var(--text)' }}>{f.notes}</div>}
  </div>
) : null);

function ScanModal({ roll, scan, frame, onClose }) {
  const [exif, setExif] = useState(null);
  return (
    <Modal title={scan.path.split('/').pop()} onClose={onClose}>
      <img src={`/api/files/${scan.id}/preview?size=large`} alt="" style={{ width: '100%', background: 'var(--photo-bg)', borderRadius: 8 }} />
      <div className="small" style={{ margin: '.5rem 0' }}><strong>Frame {frame?.number ?? '?'}</strong> <FrameLine f={frame} /></div>
      <div className="small" style={{ margin: '.5rem 0' }}>🗂 {filedAt(roll) ? <>Negative: <strong>{filedAt(roll)}, frame {frame?.number ?? '?'}</strong> {roll.binder_note}</> : <span className="muted">No binder set for this roll. Add it under <a href={`#/rolls/${roll.id}?tab=details`}>Details</a>.</span>}</div>
      {scan.original_name && <div className="muted small" style={{ margin: '.5rem 0' }}>Originally named <span className="mono">{scan.original_name}</span></div>}
      <div className="row">
        <button onClick={() => get(`/api/scans/${scan.id}/exif`, { cache: false }).then((d) => setExif({ label: 'Current file tags', d }))}>Current tags</button>
        {window.glassine?.reveal && <button onClick={async () => {
          const st = await get('/api/settings', { cache: false });
          if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${scan.path}`);
        }}>Show in folder</button>}
        {scan.has_original_exif ? <button onClick={() => get(`/api/scans/${scan.id}/original-exif`).then((d) => setExif({ label: 'Original EXIF (before write-back)', d }))}>Original EXIF</button> : null}
      </div>
      {exif && <><h3 style={{ marginTop: '.75rem' }}>{exif.label}</h3><pre className="tags">{JSON.stringify(exif.d, null, 1)}</pre></>}
    </Modal>
  );
}

function Frames({ roll, reload }) {
  const lenses = useLoad(() => get('/api/lenses'));
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState(null);
  const [sel, setSel] = useState([]); // selected frame ids
  const [anchor, setAnchor] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [range, setRange] = useState(null);
  const photos = roll.frames.some((f) => f.photo); // reference photos from the phone
  const guesses = roll.frames.filter((f) => f.assumed);
  const tick = (e, i) => {
    const id = roll.frames[i].id;
    if (e.nativeEvent.shiftKey && anchor != null) {
      const ids = roll.frames.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).map((f) => f.id);
      setSel((s) => [...new Set([...s, ...ids])]);
    } else setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    setAnchor(i);
  };
  const confirmAll = async () => { await post('/api/frames/bulk', { frame_ids: guesses.map((f) => f.id), set: { assumed: null } }); reload(); };
  const addRange = async (e) => {
    e.preventDefault(); setError(null);
    try { await post(`/api/rolls/${roll.id}/frames/range`, { from: Number(range.from), to: Number(range.to) }); setRange(null); reload(); } catch (err) { setError(err); }
  };
  const save = async (e) => {
    e.preventDefault();
    setError(null);
    const body = clean({
      number: edit.number, lens_id: edit.lens_id, aperture: edit.aperture, shutter: edit.shutter, exposure_comp: edit.exposure_comp,
      taken_at: edit.taken_at, location: edit.location, filter: edit.filter, lat: edit.lat, lng: edit.lng, place_point: edit.place_point, notes: edit.notes,
    }, ['number', 'lens_id', 'aperture', 'exposure_comp', 'lat', 'lng']);
    try {
      if (edit.id) await patch(`/api/frames/${edit.id}`, body);
      else await post(`/api/rolls/${roll.id}/frames`, { ...body, client_id: clientId() });
      setEdit(null); reload();
    } catch (err) { setError(err); }
  };
  const remove = async () => { await del(`/api/frames/${edit.id}`); setEdit(null); reload(); };
  return (
    <div className="stack">
      <div className="row">
        {roll.status === 'loaded' && roll.log_mode !== 'roll_only' && <button className="primary" onClick={() => go(`/log/${roll.id}`)}>Open shot logger</button>}
        <button onClick={() => { setError(null); setEdit({ number: (roll.frames.at(-1)?.number ?? 0) + 1, lens_id: roll.frames.at(-1)?.lens_id ?? roll.camera?.default_lens_id ?? '' }); }}>+ Add frame</button>
        <button onClick={() => { setError(null); setRange({ from: 1, to: roll.exposures || 36 }); }}>+ Add several…</button>
        <span className="grow" />
        {sel.length > 0 && <><span className="muted small">{sel.length} selected</span><button className="primary" onClick={() => setBulk(true)}>Edit together…</button><button className="ghost" onClick={() => setSel([])}>Clear</button></>}
      </div>
      {guesses.length > 0 && (
        <div className="notice row spread">
          <span>{guesses.length} frame{guesses.length === 1 ? ' has' : 's have'} settings Quick Shot carried over. Assumed apertures and shutter speeds aren't written to your scans until you confirm them.</span>
          <button onClick={confirmAll}>Confirm all</button>
        </div>
      )}
      {bulk && <BulkEdit frameIds={sel} lenses={lenses.data || []} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSel([]); reload(); }} />}
      {range && (
        <Modal title="Add several frames" onClose={() => setRange(null)}>
          <form className="stack" onSubmit={addRange}>
            <p className="muted small" style={{ margin: 0 }}>Adds empty frames you can then select and edit together. Frames that already exist are left alone.</p>
            <div className="form-grid">
              <label>From<input type="number" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
              <label>To<input type="number" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
            </div>
            <ErrorBox error={error} />
            <button className="primary big" type="submit">Add frames</button>
          </form>
        </Modal>
      )}
      {roll.frames.length === 0 ? <p className="muted">{roll.log_mode === 'roll_only' ? 'This roll is set to whole roll only, so frames aren\'t expected.' : 'No frames logged. That\'s fine:'} Scans can still be tagged with roll-level data.</p> : (
        <div className="card table-wrap">
          <table>
            <thead><tr><th style={{ width: 30 }}><input type="checkbox" className="tickbox" aria-label="Select all frames" checked={sel.length === roll.frames.length} onChange={(e) => setSel(e.target.checked ? roll.frames.map((f) => f.id) : [])} /></th><th>#</th><th>Lens</th><th>f/</th><th>Shutter</th><th>EV</th><th>Taken</th><th>GPS</th><th>Filter</th><th>Notes</th>{photos && <th>Reference</th>}</tr></thead>
            <tbody>
              {roll.frames.map((f, i) => (
                <tr key={f.id} className="click" onClick={() => { setError(null); setEdit({ ...f }); }}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="tickbox" aria-label={`Select frame ${f.number}`} checked={sel.includes(f.id)} onChange={(e) => tick(e, i)} /></td>
                  <td><strong>{f.number}</strong></td>
                  {[['lens_id', f.lens_name], ['aperture', f.aperture], ['shutter', f.shutter]].map(([k, val]) => <td key={k}><span className={isAssumed(f, k) ? 'assumed' : ''} title={isAssumed(f, k) ? 'Assumed' : undefined}>{val}</span></td>)}
                  <td>{f.exposure_comp || ''}</td><td className="small">{dateTime(f.taken_at)}</td>
                  <td className="small">{f.lat != null ? '📍' : ''}</td><td className="small">{f.filter}</td><td className="small">{f.notes}</td>
                  {photos && <td><ReferencePhoto frame={f} onRemoved={reload} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && (
        <Modal title={edit.id ? `Frame ${edit.number}` : 'Add frame'} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="stack">
            <Fields value={edit} onChange={(n) => setEdit(n.location === edit.location && (n.lat !== edit.lat || n.lng !== edit.lng) ? { ...n, place_point: null } : n)} fields={[
              { k: 'number', label: 'Frame #', type: 'number' },
              { k: 'lens_id', label: roll.lens_name ? `Lens (blank = ${roll.lens_name})` : 'Lens', gear: { kind: 'lenses', list: lenses.data || [], onAdded: lenses.reload } },
              { k: 'aperture', label: 'Aperture (f/)', type: 'number', step: 'any' },
              { k: 'shutter', label: "Shutter ('1/125', '2', 'B')" },
              { k: 'exposure_comp', label: 'Exposure comp (EV)', type: 'number', step: 'any' },
              { k: 'taken_at', label: 'Taken at', type: 'datetime-local' },
              { k: 'location', label: 'Location', place: framePoint },
              { k: 'filter', label: 'Filters', placeholder: 'e.g. Yellow, ND8' },
              { k: 'lat', label: 'Latitude', type: 'number', step: 'any' },
              { k: 'lng', label: 'Longitude', type: 'number', step: 'any' },
              { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
            ]} />
            <ErrorBox error={error} />
            <div className="row">
              {edit.id && <button type="button" className="danger" onClick={remove}>Delete</button>}
              <button type="submit" className="primary grow">Save</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/** A chosen place fills in the frame's point, but never replaces one from GPS or typed by hand. */
const framePoint = (p, v) => {
  const own = v.lat != null && v.lat !== '' && !v.place_point;
  return own ? {} : { lat: p?.lat ?? null, lng: p?.lng ?? null, place_point: p ? 1 : null };
};

const DETAIL_FIELDS = (stocks, lenses) => [
  { k: 'code', label: 'Roll code' },
  { k: 'status', label: 'Status', required: true, options: STATUSES.map((s) => [s, STATUS_LABEL[s]]) },
  { k: 'stock_id', label: 'Film stock', required: true, gear: { kind: 'stocks', list: stocks } },
  { k: 'format', label: 'Format', required: true, options: FORMATS.map((f) => [f, FORMAT_LABEL[f]]) },
  { k: 'exposures', label: 'Exposures', type: 'number' },
  { k: 'purchased_on', label: 'Bought on', type: 'date' },
  { k: 'supplier', label: 'Supplier' },
  { k: 'price', label: 'Price', type: 'number', step: '0.01' },
  { k: 'expires_on', label: 'Expires', type: 'date' },
  { k: 'storage', label: 'Storage', options: ['fridge', 'freezer', 'shelf'] },
  { k: 'log_mode', label: 'Logging', required: true, options: [['frames', 'Log each frame'], ['roll_only', 'Whole roll only']] },
  { k: 'lens_id', label: 'Lens (frames without their own)', gear: { kind: 'lenses', list: lenses } },
  { k: 'location', label: 'Location', place: (p) => ({ lat: p?.lat ?? null, lng: p?.lng ?? null }) },
  { k: 'loaded_on', label: 'Loaded', type: 'datetime-local' },
  { k: 'shot_iso', label: 'Shot ISO', type: 'number' },
  { k: 'finished_on', label: 'Finished', type: 'datetime-local' },
  { k: 'lab', label: 'Developed by (lab)' },
  { k: 'sent_on', label: 'Sent to lab', type: 'date' },
  { k: 'returned_on', label: 'Developed / returned', type: 'date' },
  { k: 'dev_cost', label: 'Dev cost', type: 'number', step: '0.01' },
  { k: 'scanned_on', label: 'Scanned', type: 'date' },
  { k: 'scanned_by', label: 'Scanned by' },
  { k: 'scan_setup', label: 'Scan setup' },
  { k: 'binder', label: 'Negatives: binder' },
  { k: 'binder_page', label: 'Negatives: page' },
  { k: 'binder_note', label: 'Negatives: note' },
  { k: 'folder', label: 'Folder (inside the photos folder)', wide: true },
  { k: 'dev_notes', label: 'Dev notes', type: 'textarea', wide: true },
  { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
];

function Details({ roll, reload }) {
  const stocks = useLoad(() => get('/api/stocks'));
  const cameras = useLoad(() => get('/api/cameras'));
  const lenses = useLoad(() => get('/api/lenses'));
  const [v, setV] = useState(() => ({ ...roll, price: fromCents(roll.price_cents), dev_cost: fromCents(roll.dev_cost_cents) }));
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const startCams = roll.cameras.length ? roll.cameras.map((c) => ({ camera_id: c.camera_id, start_frame: c.start_frame })) : [{ camera_id: roll.camera_id ?? '', start_frame: 1 }];
  const [cams, setCams] = useState(startCams);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!stocks.data || !cameras.data || !lenses.data) return <p className="muted">Loading…</p>;
  const fields = DETAIL_FIELDS(stocks.data, lenses.data);
  const save = async (e) => {
    e.preventDefault();
    setError(null); setSaved(false);
    const keys = fields.map((f) => f.k).filter((k) => k !== 'price' && k !== 'dev_cost');
    const body = clean(Object.fromEntries(keys.map((k) => [k, v[k]])), ['stock_id', 'exposures', 'lens_id', 'shot_iso']);
    body.lat = v.lat ?? null; body.lng = v.lng ?? null;
    body.price_cents = toCents(v.price);
    body.dev_cost_cents = toCents(v.dev_cost);
    try {
      await patch(`/api/rolls/${roll.id}`, body);
      const chosen = cams.filter((c) => c.camera_id);
      if (JSON.stringify(cams) !== JSON.stringify(startCams)) {
        if (chosen.length) await put(`/api/rolls/${roll.id}/cameras`, { cameras: chosen });
        else await patch(`/api/rolls/${roll.id}`, { camera_id: null });
      }
      setSaved(true); reload();
    }
    catch (err) { setError(err); }
  };
  return (
    <form onSubmit={save} className="stack card">
      <p className="muted small" style={{ margin: 0 }}>Correct any field here, including status. Status changes are recorded in the history.</p>
      <Fields fields={fields} value={v} onChange={setV} />
      <div>
        <div className="section-label">Camera{cams.length > 1 ? 's' : ''}</div>
        {cams.map((c, i) => {
          const change = (o) => setCams(cams.map((x, j) => (j === i ? { ...x, ...o } : x)));
          return (
            <div key={i} className="row" style={{ marginBottom: '.4rem' }}>
              <div style={{ width: 260 }}><GearPicker label={cams.length > 1 ? `Camera ${i + 1}` : 'Camera'} kind="cameras" list={cameras.data} format={v.format} value={c.camera_id} onAdded={cameras.reload} onChange={(x) => change({ camera_id: x })} /></div>
              {cams.length > 1 && <span className="row">from frame {i === 0 ? '1' : <input aria-label="First frame" type="number" min="2" style={{ width: 80 }} value={c.start_frame} onChange={(e) => change({ start_frame: Number(e.target.value) })} />}</span>}
              {i > 0 && <button type="button" className="ghost small" onClick={() => setCams(cams.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          );
        })}
        <button type="button" className="ghost small" onClick={() => setCams([...cams, { camera_id: '', start_frame: (cams.at(-1).start_frame || 1) + 1 }])}>+ Moved to another camera part-way</button>
      </div>
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>Delete roll</button>
        <span className="grow" />
        {saved && <span className="badge green">Saved</span>}
        <button type="submit" className="primary">Save changes</button>
      </div>
      {confirmDelete && (
        <Modal title="Delete this roll?" onClose={() => setConfirmDelete(false)}>
          <p>Deletes the roll, its frames, history and scan records from Glassine. Scan files on disk are not touched.</p>
          <button className="danger big" type="button" onClick={async () => { await del(`/api/rolls/${roll.id}`); go('/rolls'); }}>Delete roll</button>
        </Modal>
      )}
    </form>
  );
}

function History({ roll }) {
  return (
    <div className="card">
      <table>
        <thead><tr><th>When</th><th>Change</th><th>Note</th></tr></thead>
        <tbody>
          {roll.events.map((e) => (
            <tr key={e.id}>
              <td className="small">{dateTime(e.at)}</td>
              <td>{e.from_status ? `${STATUS_LABEL[e.from_status]} → ` : ''}{STATUS_LABEL[e.to_status]}</td>
              <td className="small muted">{e.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
