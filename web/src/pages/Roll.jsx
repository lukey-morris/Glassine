import { useEffect, useState } from 'react';
import { get, post, put, patch, del, enqueue, clientId } from '../api.js';
import { useLoad, DateTime, Loading, Skeleton, Modal, Fields, ErrorBox, ExpiryBadge, PageHead, Menu, Empty, clean } from '../ui.jsx';
import { STATUSES, STATUS_LABEL, formatLabel, TYPE_LABEL, stockName, isoLabel, money, toCents, fromCents, todayLocal, nowLocal, filedAt, isAssumed, day, when, plural, focusLabel, MODE_LABEL } from '../format.js';
import { go, trailTo, toQuery } from '../router.js';
import { useFormats } from '../formats.js';
import ScanSetup from '../ScanSetup.jsx';
import ExposureList, { FOCUS_FIELD, MODE_FIELD, focusText } from '../Exposures.jsx';
import FrameLocation from '../FrameLocation.jsx';
import ReferencePhoto from '../ReferencePhoto.jsx';
import ScanIngest from './ScanIngest.jsx';
import ExifWrite from './ExifWrite.jsx';
import GearPicker from '../picker.jsx';
import BulkEdit from '../BulkEdit.jsx';
import { MoveRollDialog, fullWith } from './Cameras.jsx';
import { ExportSheet } from './Print.jsx';
import ContactSheet from '../ContactSheet.jsx';
import ImportDialog from './Import.jsx';
import { finishRoll } from '../next.jsx';
import { clearToast, notify } from '../toast.jsx';
import EditDate, { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import Canister from '../canister.jsx';

const STEP_DATE = { in_stock: 'purchased_on', loaded: 'loaded_on', exposed: 'finished_on', at_lab: 'sent_on', developed: 'returned_on', scanned: 'scanned_on' };
const TABS = { sheet: 'Contact sheet', frames: 'Frames', scans: 'Scans', metadata: 'Metadata', details: 'Details', history: 'History' };

export default function Roll({ id, tab }) {
  const state = useLoad(() => get(`/api/rolls/${id}`), [id]);
  return (
    <Loading state={state}>
      {(roll) => <RollView roll={roll} tab={tab || (roll.scans.length ? 'sheet' : 'frames')} reload={state.reload} />}
    </Loading>
  );
}

/** The roll's life as a dotted line. Click a step it has reached to change its date. */
function Timeline({ roll }) {
  const now = STATUSES.indexOf(roll.status);
  return (
    <ol className="line" aria-label="Roll progress">
      {STATUSES.map((s, i) => {
        const name = s === 'at_lab' && i < now && !roll.sent_on ? 'No lab' : s === 'in_stock' ? 'Bought' : STATUS_LABEL[s];
        return (
          <li key={s} className={i === now ? 'now' : i < now ? 'done' : ''} aria-current={i === now ? 'step' : undefined}>
            {i > now ? <>{name}<small /></> : <RollDate roll={roll} k={STEP_DATE[s]} className="">{name}<small>{day(roll[STEP_DATE[s]]) || 'Add date'}</small></RollDate>}
          </li>
        );
      })}
    </ol>
  );
}

/** Back to the Rolls list as it was: "Leica M4, 2026" keeps the filters and sorting, "Rolls" only the sorting. */
function Crumbs({ roll }) {
  const t = trailTo(roll.id);
  const to = (q) => { const s = toQuery(q); return `#/rolls${s ? `?${s}` : ''}`; };
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <a href={to(t ? { sort: t.query.sort, dir: t.query.dir } : {})}>Rolls</a>
      {t?.label && <><i aria-hidden="true">/</i><a href={to(t.query)}>{t.label}</a></>}
      <i aria-hidden="true">/</i><span aria-current="page">{roll.code || 'No code yet'}</span>
    </nav>
  );
}

const stepLabel = (roll, s) => (s === 'loaded' ? 'Load into camera' : s === 'developed' && roll.status === 'exposed' ? 'Developed at home' : s === 'at_lab' ? 'Send to lab' : `Mark ${STATUS_LABEL[s].toLowerCase()}`);

function RollView({ roll, tab, reload }) {
  const [stepTo, setStepTo] = useState(null);
  const [moving, setMoving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const setTab = (t) => { location.hash = `/rolls/${roll.id}?tab=${t}`; };
  const whole = roll.log_mode === 'roll_only';
  // One main action, the other next steps beside it, everything else in the menu.
  const step = (s) => [stepLabel(roll, s), () => (s === 'exposed' ? finishRoll(roll) : setStepTo(s))];
  const steps = roll.next_statuses.map((s) => (s === 'exposed' ? ['Finish roll', step(s)[1]] : step(s)));
  if (roll.status === 'loaded' && !whole && roll.camera_id) steps.unshift(['Log a frame', () => go(`/log/${roll.id}`)]);
  if (roll.status === 'loaded' && !roll.camera_id) steps.unshift(['Load again', () => setMoving(true)]);
  if (roll.status === 'developed') steps.unshift(['Import scans', () => setImporting(true)]);
  if (roll.status === 'scanned') steps.unshift(['Export contact sheet', () => setExporting(true)]);
  const facts = [
    ['Camera', (roll.camera_names || roll.camera_name) && `${roll.camera_names || roll.camera_name}${roll.status === 'loaded' && !roll.camera_id ? ' (taken out)' : roll.back ? `, back ${roll.back}` : ''}`],
    ['Lens', roll.lens_name], [roll.shot_iso ? 'Shot at' : 'Speed', isoLabel(roll)],
    ['Type', `${TYPE_LABEL[roll.stock_type]}${roll.stock_process !== 'BW' ? `, ${roll.stock_process}` : ''}`],
    ['Expires', (roll.expires_on || ['in_stock', 'loaded'].includes(roll.status)) && <RollDate roll={roll} k="expires_on" />],
    ['Place', roll.location], ['Developed by', roll.lab], ['Scanned by', roll.scanned_by],
    ['Cost', roll.cost_cents != null && money(roll.cost_cents)],
    ['Negatives', (filedAt(roll) || roll.binder_note) && [filedAt(roll), roll.binder_note].filter(Boolean).join(' · ')],
  ].filter(([, v]) => v);
  return (
    <div className="page">
      <div className="with-crumbs">
      <Crumbs roll={roll} />
      <PageHead title={stockName(roll)} art={<Canister film={roll} format={roll.format} size={96} />}
        sub={[roll.code || 'No code yet', formatLabel(roll.format), roll.exposures && plural(roll.exposures, 'frame'), roll.cost_per_frame_cents != null && `${money(roll.cost_per_frame_cents)} a frame`].filter(Boolean).join(', ')}>
        {['expired', 'expiring'].includes(roll.expiry_state) && <ExpiryBadge state={roll.expiry_state} date={roll.expires_on} />}
        {steps.slice(1).map(([l, act]) => <button key={l} onClick={act}>{l}</button>)}
        {steps[0] && <button className="primary" onClick={steps[0][1]}>{steps[0][0]}</button>}
        {roll.status !== 'in_stock' && (
          <Menu label="More for this roll">
            {roll.status === 'loaded' && roll.camera_id && <button onClick={() => setMoving(true)}>Move or take out</button>}
            {roll.status !== 'scanned' && <button onClick={() => setExporting(true)}>Export contact sheet</button>}
            <a className="btn" href={`/api/export/shots.csv?id=${roll.id}`} download>Export shot log (CSV)</a>
            {roll.code && <a className="btn" href={`#/labels?ids=${roll.id}`}>Print a sleeve label</a>}
            {roll.folder && <a className="btn" href={`#/library?path=${encodeURIComponent(roll.folder)}`}>Open in Library</a>}
          </Menu>
        )}
      </PageHead>
      </div>
      <section style={{ display: 'grid', gap: 28 }}>
        <Timeline roll={roll} />
        <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt className="lbl">{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>

      <div className="row spread">
        <div className="tabs" role="group" aria-label="Roll sections">
          {Object.entries(TABS).map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === 'sheet' && roll.folder && roll.scans.length > 0 && <a className="btn" href={`#/library?path=${encodeURIComponent(roll.folder)}`}>Edit in Library</a>}
      </div>

      <div className="tab-body">
        {tab === 'sheet' && <ContactSheet roll={roll} reload={reload} />}
        {tab === 'frames' && <Frames roll={roll} reload={reload} />}
        {tab === 'scans' && <ScanIngest roll={roll} onDone={() => { reload(); setTab('metadata'); }} onRenamed={reload} />}
        {tab === 'metadata' && <ExifWrite roll={roll} onDone={reload} />}
        {tab === 'details' && <Details roll={roll} reload={reload} />}
        {tab === 'history' && <History roll={roll} />}
      </div>

      {moving && <MoveRollDialog roll={roll} onClose={() => setMoving(false)} onDone={() => { clearToast(); setMoving(false); reload(); }} />}
      {exporting && <ExportSheet roll={roll} onClose={() => setExporting(false)} />}
      {importing && <ImportDialog rollId={roll.id} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); setTab('sheet'); }} />}
      {stepTo === 'loaded' && <LoadDialog roll={roll} onClose={() => setStepTo(null)} onDone={() => { clearToast(); setStepTo(null); reload(); }} />}
      {stepTo && stepTo !== 'loaded' && <StepDialog roll={roll} to={stepTo} onClose={() => setStepTo(null)} onDone={() => { clearToast(); setStepTo(null); reload(); }} />}
    </div>
  );
}

export function StepDialog({ roll, to, onClose, onDone }) {
  const datetime = to === 'exposed';
  const [v, setV] = useState({
    date: datetime ? nowLocal().slice(0, 16) : todayLocal(),
    lab: roll.lab || (to === 'developed' && roll.status === 'exposed' ? 'home' : ''),
    dev_notes: roll.dev_notes || '', dev_cost: fromCents(roll.dev_cost_cents), scan_setup: roll.scan_setup || '', scan_recipe_id: roll.scan_recipe_id, scanned_by: roll.scanned_by || '', binder: roll.binder || '', binder_page: roll.binder_page || '', note: '',
  });
  const [error, setError] = useState(null);
  const fields = [{ k: 'date', label: 'Date', type: datetime ? 'datetime-local' : 'date' }];
  if (to === 'at_lab' || to === 'developed') fields.push({ k: 'lab', label: "Developed by (lab, or 'home')" }, { k: 'dev_cost', label: 'Dev cost', type: 'number', step: '0.01' });
  if (to === 'developed') fields.push({ k: 'dev_notes', label: 'Dev notes (developer, dilution, time, temp)', type: 'textarea', wide: true });
  if (to === 'scanned') fields.push({ k: 'scanned_by', label: 'Scanned by' });
  const filing = to === 'developed' || to === 'scanned';
  if (filing) fields.push({ k: 'binder', label: 'Negatives: binder' }, { k: 'binder_page', label: 'Negatives: page' });
  fields.push({ k: 'note', label: 'Note for history', wide: true });
  const submit = async (e) => {
    e.preventDefault();
    const body = { to, date: v.date || null, note: v.note || null };
    if (fields.find((f) => f.k === 'lab')) { body.lab = v.lab || null; body.dev_cost_cents = toCents(v.dev_cost); }
    if (to === 'developed') body.dev_notes = v.dev_notes || null;
    if (to === 'scanned') { Object.assign(body, v.scan_recipe_id ? { scan_recipe_id: v.scan_recipe_id } : { scan_setup: v.scan_setup || null }); body.scanned_by = v.scanned_by || null; }
    try { await enqueue('POST', `/api/rolls/${roll.id}/status`, body, { wait: true });
      if (filing && (v.binder !== (roll.binder || '') || v.binder_page !== (roll.binder_page || ''))) await patch(`/api/rolls/${roll.id}`, { binder: v.binder || null, binder_page: v.binder_page || null });
      onDone(); }
    catch (err) { setError(err); }
  };
  return (
    <Modal title={`${STATUS_LABEL[to]}: ${roll.code || stockName(roll)}`} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <Fields fields={fields} value={v} onChange={setV} />
        {to === 'scanned' && <ScanSetup roll={roll} value={v} suggest={!roll.scanned_by} onChange={(o) => setV((x) => ({ ...x, ...o }))} />}
        <ErrorBox error={error} />
        <button className="primary big" type="submit">Mark {STATUS_LABEL[to].toLowerCase()}</button>
      </form>
    </Modal>
  );
}

export function LoadDialog({ roll, onClose, onDone }) {
  const cams = useLoad(() => get('/api/cameras/loaded'));
  const check = useLoad(() => get(`/api/rolls/${roll.id}/load-check`), [roll.id]);
  const [cam, setCam] = useState('');
  const [iso, setIso] = useState(null);
  const [on, setOn] = useState(() => nowLocal().slice(0, 16));
  const [error, setError] = useState(null);
  const isoVal = iso ?? String(check.data?.suggested_iso ?? roll.box_iso);
  const load = async (e) => {
    e.preventDefault();
    try { await post(`/api/rolls/${roll.id}/load`, { camera_id: Number(cam), shot_iso: Number(isoVal), date: on || undefined }); onDone(); }
    catch (e) { setError(e); }
  };
  return (
    <Modal title={`Load ${stockName(roll)}`} onClose={onClose}>
      <Loading state={cams}>
        {(list) => {
          const fits = list.filter((c) => c.format === roll.format);
          return (
            <form className="stack" onSubmit={load}>
              <GearPicker label={`Camera (${formatLabel(roll.format)})`} kind="cameras" required list={fits} format={roll.format} fixedFormat
                disabled={fullWith} value={cam} onChange={setCam} />
              {check.data?.expired && (
                <div className="notice">
                  Expired {check.data.expired.years_past} years ago. Rule of thumb: overexpose about 1 stop per decade
                  (≈{check.data.expired.stops.toFixed(1)} stops here), so ISO {check.data.expired.suggested_iso} is pre-filled. Storage matters, so adjust to taste.
                </div>
              )}
              <label>Shoot at ISO<input type="number" value={isoVal} onChange={(e) => setIso(e.target.value)} /></label>
              <DateTime label="Loaded on" value={on} required onChange={setOn} />
              <ErrorBox error={error} />
              <button className="primary big" type="submit">Load roll</button>
            </form>
          );
        }}
      </Loading>
    </Modal>
  );
}

const DETAILS = ['lens_id', 'aperture', 'shutter', 'exposure_comp', 'taken_at', 'lat', 'lng', 'location', 'filter', 'notes', 'focus', 'exposure_mode', 'photo'];

function Frames({ roll, reload }) {
  const lenses = useLoad(() => get('/api/lenses'));
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState(null);
  const [sel, setSel] = useState([]); // selected frame ids
  const [anchor, setAnchor] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [range, setRange] = useState(null);
  const photos = roll.frames.some((f) => f.photo); // reference photos from the phone
  const focus = roll.frames.some((f) => f.focus), modes = roll.frames.some((f) => f.exposure_mode);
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
      taken_at: edit.taken_at, location: edit.location, filter: edit.filter, focus: edit.focus, exposure_mode: edit.exposure_mode, lat: edit.lat, lng: edit.lng, place_point: edit.place_point, notes: edit.notes,
    }, ['number', 'lens_id', 'aperture', 'exposure_comp', 'lat', 'lng']);
    try {
      if (edit.id) await patch(`/api/frames/${edit.id}`, body);
      else await post(`/api/rolls/${roll.id}/frames`, { ...body, client_id: clientId() });
      setEdit(null); reload();
    } catch (err) { setError(err); }
  };
  const scanned = new Set(roll.scans.map((s) => s.frame_id));
  /** Deleting clears what was logged and keeps the frame. Only empty frames without a scan can be taken off the roll. */
  const isEmpty = (f) => !f.exposures && !DETAILS.some((k) => f[k] != null && f[k] !== '');
  const deleting = (ids) => {
    const frames = roll.frames.filter((f) => ids.includes(f.id));
    if (!frames.every(isEmpty)) return { label: 'Delete details', details_only: true };
    return frames.some((f) => scanned.has(f.id)) ? null : { label: frames.length === 1 ? 'Remove frame' : 'Remove frames', details_only: false };
  };
  const removeFrames = async (ids) => {
    const { details_only } = deleting(ids);
    setError(null);
    try {
      const r = await post('/api/frames/delete', { frame_ids: ids, details_only });
      setEdit(null); setSel((s) => s.filter((id) => !ids.includes(id))); reload();
      notify(details_only ? `Deleted the details of ${plural(r.deleted, 'frame')}` : `Removed ${plural(r.deleted, 'empty frame')}`, async () => {
        try { await post('/api/frames/undelete', { undo: r.undo }); } catch (err) { notify(err.message); }
        window.dispatchEvent(new Event('rolls-changed'));
      });
    } catch (err) { setError(err); }
  };
  return (
    <div className="stack">
      <div className="row">
        {roll.status === 'loaded' && roll.log_mode !== 'roll_only' && <button onClick={() => go(`/log/${roll.id}`)}>Open shot logger</button>}
        <button onClick={() => { setError(null); setEdit({ number: (roll.frames.at(-1)?.number ?? 0) + 1, lens_id: roll.frames.at(-1)?.lens_id ?? roll.camera?.default_lens_id ?? '' }); }}>Add frame</button>
        <button onClick={() => { setError(null); setRange({ from: 1, to: roll.exposures || 36 }); }}>Add several</button>
        <span className="grow" />
        {sel.length > 0 && <><span className="muted small">{sel.length} selected</span><button className="primary" onClick={() => setBulk(true)}>Edit together</button>{deleting(sel) && <button className="danger" onClick={() => removeFrames(sel)}>{deleting(sel).label}</button>}<button className="ghost" onClick={() => setSel([])}>Deselect</button></>}
      </div>
      {!edit && !range && <ErrorBox error={error} />}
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
      {roll.frames.length === 0 ? <div className="card"><Empty>{roll.log_mode === 'roll_only' ? 'This roll is set to whole roll only, so frames aren\'t expected.' : 'No frames logged, and that\'s fine.'} Scans can still be tagged with the roll's camera, film and place.</Empty></div> : (
        <div className="card table-wrap">
          <table>
            <thead><tr><th style={{ width: 30 }}><input type="checkbox" className="tickbox" aria-label="Select all frames" checked={sel.length === roll.frames.length} onChange={(e) => setSel(e.target.checked ? roll.frames.map((f) => f.id) : [])} /></th><th>#</th><th>Lens</th><th>f/</th><th>Shutter</th><th>EV</th>{focus && <th>Focus</th>}{modes && <th>Mode</th>}<th>Taken</th><th>GPS</th><th>Filter</th><th>Notes</th>{photos && <th>Reference</th>}</tr></thead>
            <tbody>
              {roll.frames.map((f, i) => (
                <tr key={f.id} className="click" onClick={() => { setError(null); setEdit({ ...f, focus: focusText(f.focus) }); }}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="tickbox" aria-label={`Select frame ${f.number}`} checked={sel.includes(f.id)} onChange={(e) => tick(e, i)} /></td>
                  <td className="nowrap"><strong>{f.number}</strong>{f.exposures && <span className="badge" style={{ marginLeft: 6 }} title={`${f.exposures.length + 1} exposures on this frame`}>×{f.exposures.length + 1}</span>}</td>
                  {[['lens_id', f.lens_name], ['aperture', f.aperture], ['shutter', f.shutter]].map(([k, val]) => <td key={k}><span className={isAssumed(f, k) ? 'assumed' : ''} title={isAssumed(f, k) ? 'Assumed' : undefined}>{val}</span></td>)}
                  <td>{f.exposure_comp || ''}</td>{focus && <td className="nowrap">{focusLabel(f.focus)}</td>}{modes && <td className="small">{MODE_LABEL[f.exposure_mode]}</td>}<td className="small nowrap">{when(f.taken_at)}</td>
                  <td className="small">{f.lat != null && <Icon name="pin" size={16} label="Has a location" />}</td><td className="small">{f.filter}</td><td className="small">{f.notes}</td>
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
            <FrameLocation frame={edit} others={roll.frames.filter((f) => f.id !== edit.id)} start={roll} onChange={(c) => setEdit((e) => ({ ...e, ...c, moved: true }))}>
              {edit.moved && <div className="muted small">{edit.lat != null && edit.lat !== '' ? 'Location changed' : 'Location removed'}. Save to keep it.</div>}
            </FrameLocation>
            <Fields value={edit} onChange={(n) => setEdit(n.location === edit.location && (n.lat !== edit.lat || n.lng !== edit.lng) ? { ...n, place_point: null } : n)} fields={[
              { k: 'number', label: 'Frame #', type: 'number' },
              { k: 'lens_id', label: roll.lens_name ? `Lens (blank = ${roll.lens_name})` : 'Lens', gear: { kind: 'lenses', list: lenses.data || [], onAdded: lenses.reload } },
              { k: 'aperture', label: 'Aperture (f/)', type: 'number', step: 'any' },
              { k: 'shutter', label: "Shutter ('1/125', '2', 'B')" },
              { k: 'exposure_comp', label: 'Exposure comp (EV)', type: 'number', step: 'any' },
              { k: 'taken_at', label: 'Taken at', type: 'datetime-local' },
              { k: 'location', label: 'Location', place: framePoint },
              FOCUS_FIELD, MODE_FIELD,
              { k: 'filter', label: 'Filters', placeholder: 'e.g. Yellow, ND8' },
              { k: 'lat', label: 'Latitude', type: 'number', step: 'any' },
              { k: 'lng', label: 'Longitude', type: 'number', step: 'any' },
              { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
            ]} />
            {edit.id && <ExposureList rollId={roll.id} frame={roll.frames.find((f) => f.id === edit.id) || edit} lenses={lenses.data || []} onChanged={reload} />}
            <ErrorBox error={error} />
            <div className="row">
              {edit.id && deleting([edit.id]) && <button type="button" className="danger" onClick={() => removeFrames([edit.id])}>{deleting([edit.id]).label}</button>}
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

const DETAIL_FIELDS = (stocks, lenses, formats) => [
  { k: 'code', label: 'Roll code' },
  { k: 'status', label: 'Status', required: true, options: STATUSES.map((s) => [s, STATUS_LABEL[s]]) },
  { k: 'stock_id', label: 'Film stock', required: true, gear: { kind: 'stocks', list: stocks } },
  { k: 'format', label: 'Format', required: true, options: formats },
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
  { k: 'binder', label: 'Negatives: binder' },
  { k: 'binder_page', label: 'Negatives: page' },
  { k: 'binder_note', label: 'Negatives: note' },
  { k: 'folder', label: 'Folder (inside the photos folder)', wide: true },
  { k: 'dev_notes', label: 'Dev notes', type: 'textarea', wide: true },
  { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
];

function Details({ roll, reload }) {
  const formats = useFormats();
  const stocks = useLoad(() => get('/api/stocks'));
  const cameras = useLoad(() => get('/api/cameras'));
  const lenses = useLoad(() => get('/api/lenses'));
  const [v, setV] = useState(() => ({ ...roll, price: fromCents(roll.price_cents), dev_cost: fromCents(roll.dev_cost_cents) }));
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  // A date changed on the line above, while this form is open, shows here too.
  const dates = [...Object.values(STEP_DATE), 'expires_on'];
  useEffect(() => { setV((x) => ({ ...x, ...Object.fromEntries(dates.map((k) => [k, roll[k]])) })); }, dates.map((k) => roll[k])); // eslint-disable-line react-hooks/exhaustive-deps
  const startCams = roll.cameras.length ? roll.cameras.map((c) => ({ camera_id: c.camera_id, start_frame: c.start_frame })) : [{ camera_id: roll.camera_id ?? '', start_frame: 1 }];
  const [cams, setCams] = useState(startCams);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!stocks.data || !cameras.data || !lenses.data) return <Skeleton />;
  const fields = DETAIL_FIELDS(stocks.data, lenses.data, formats);
  const save = async (e) => {
    e.preventDefault();
    setError(null); setSaved(false);
    const keys = fields.map((f) => f.k).filter((k) => k !== 'price' && k !== 'dev_cost');
    const body = clean(Object.fromEntries(keys.map((k) => [k, v[k]])), ['stock_id', 'exposures', 'lens_id', 'shot_iso']);
    Object.assign(body, v.scan_recipe_id ? { scan_recipe_id: v.scan_recipe_id } : { scan_recipe_id: null, scan_setup: v.scan_setup || null });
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
      <ScanSetup roll={{ ...roll, stock_id: Number(v.stock_id) }} value={v} onChange={(o) => setV((x) => ({ ...x, ...o }))} />
      <div>
        <div className="section-label">Camera{cams.length > 1 ? 's' : ''}</div>
        {cams.map((c, i) => {
          const change = (o) => setCams(cams.map((x, j) => (j === i ? { ...x, ...o } : x)));
          return (
            <div key={i} className="row" style={{ marginBottom: 8 }}>
              <div style={{ width: 260 }}><GearPicker label={cams.length > 1 ? `Camera ${i + 1}` : 'Camera'} kind="cameras" list={cameras.data} format={v.format} value={c.camera_id} onAdded={cameras.reload} onChange={(x) => change({ camera_id: x })} /></div>
              {cams.length > 1 && <span className="row">from frame {i === 0 ? '1' : <input aria-label="First frame" type="number" min="2" style={{ width: 80 }} value={c.start_frame} onChange={(e) => change({ start_frame: Number(e.target.value) })} />}</span>}
              {i > 0 && <button type="button" className="ghost small danger" onClick={() => setCams(cams.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          );
        })}
        <button type="button" className="ghost small" onClick={() => setCams([...cams, { camera_id: '', start_frame: (cams.at(-1).start_frame || 1) + 1 }])}><Icon name="plus" size={18} />Moved to another camera part-way</button>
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
    <div className="card table-wrap">
      <table>
        <thead><tr><th>When</th><th>Change</th><th>Note</th></tr></thead>
        <tbody>
          {roll.events.map((e) => (
            <tr key={e.id}>
              <td className="small nowrap"><EditDate label={STATUS_LABEL[e.to_status]} time required value={e.at.replace(' ', 'T')} save={(at) => patch(`/api/rolls/${roll.id}/events/${e.id}`, { at })} /></td>
              <td>{e.from_status ? `${STATUS_LABEL[e.from_status]} to ` : ''}{STATUS_LABEL[e.to_status]}</td>
              <td className="small muted">{e.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
