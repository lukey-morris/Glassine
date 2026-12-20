import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, enqueue, pendingQueue, onQueueChange, clientId } from '../api.js';
import { Modal, ErrorBox } from '../ui.jsx';
import { stockName, isoLabel, nowLocal, dateTime } from '../format.js';
import { go } from '../router.js';

const FULL = [1, 1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22, 32];
const HALF = [1.2, 1.7, 2.4, 3.3, 4.8, 6.7, 9.5, 13, 19, 27];
const SHUTTERS = ['B', '30', '15', '8', '4', '2', '1', '1/2', '1/4', '1/8', '1/15', '1/30', '1/60', '1/125', '1/250', '1/500', '1/1000', '1/2000', '1/4000'];
const CARRY = ['lens_id', 'aperture', 'shutter'];

/** Apply queued (not yet synced) writes for this roll on top of the last known frames. */
export function applyQueue(frames, queue, rollId) {
  let out = frames.map((f) => ({ ...f }));
  const postUrl = `/api/rolls/${rollId}/frames`;
  for (const q of queue) {
    if (q.method === 'POST' && q.url === postUrl) {
      const b = q.body;
      const i = out.findIndex((f) => (b.client_id && f.client_id === b.client_id) || (b.number != null && f.number === b.number));
      if (i >= 0) out[i] = { ...out[i], ...b, pending: true };
      else out.push({ ...b, pending: true });
    } else if (q.method === 'PATCH' && q.url.startsWith('/api/frames/')) {
      const id = Number(q.url.split('/').pop());
      out = out.map((f) => (f.id === id ? { ...f, ...q.body, pending: true } : f));
    } else if (q.method === 'DELETE' && q.url.startsWith('/api/frames/by-client/')) {
      const cid = q.url.split('/').pop();
      out = out.filter((f) => f.client_id !== cid);
    } else if (q.method === 'DELETE' && q.url.startsWith('/api/frames/')) {
      const id = Number(q.url.split('/').pop());
      out = out.filter((f) => f.id !== id);
    }
  }
  return out.sort((a, b) => a.number - b.number);
}

const pref = (k, d) => { const v = localStorage.getItem(k); return v == null ? d : v === '1'; };

function useGeo(enabled) {
  const [pos, setPos] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (!enabled || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => { setPos({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }); setErr(null); },
      (e) => setErr(e.message || 'Location unavailable'),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return { pos, err };
}

export default function Logger({ id }) {
  const rollId = Number(id);
  const [roll, setRoll] = useState(null);
  const [lenses, setLenses] = useState([]);
  const [queue, setQueue] = useState([]);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [editing, setEditing] = useState(null); // frame being edited (else: new frame)
  const [halfStops, setHalfStops] = useState(() => pref('halfStops', false));
  const [useGps, setUseGps] = useState(() => pref('useGps', !window.glassine?.desktop));
  const [showMore, setShowMore] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [flash, setFlash] = useState(null);
  const geo = useGeo(useGps);
  const flashTimer = useRef();

  const refresh = useCallback(async () => {
    try { setRoll(await get(`/api/rolls/${rollId}`)); setError(null); }
    catch (e) { setError(e); }
  }, [rollId]);

  useEffect(() => {
    refresh();
    get('/api/lenses').then(setLenses).catch(() => {});
    pendingQueue().then(setQueue);
    return onQueueChange((q) => {
      setQueue(q);
      if (!q.some((i) => i.url.includes('/frames'))) refresh();
    });
  }, [refresh]);

  const frames = useMemo(() => (roll ? applyQueue(roll.frames, queue, rollId) : []), [roll, queue, rollId]);
  const nextNumber = frames.reduce((m, f) => Math.max(m, f.number), 0) + 1;

  // Start a fresh draft carrying over the previous frame's lens/aperture/shutter.
  const newDraft = useCallback((list = frames) => {
    const last = list[list.length - 1];
    const base = last ? Object.fromEntries(CARRY.map((k) => [k, last[k] ?? null])) : { lens_id: roll?.camera?.default_lens_id ?? null, aperture: null, shutter: null };
    setEditing(null);
    setDraft({ ...base, number: list.reduce((m, f) => Math.max(m, f.number), 0) + 1, exposure_comp: null, notes: '', taken_at: '', manualGps: false, lat: null, lng: null });
  }, [frames, roll]);

  useEffect(() => { if (roll && !draft) newDraft(); }, [roll, draft, newDraft]);

  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const toggle = (k, v) => setDraft((d) => ({ ...d, [k]: d[k] === v ? null : v }));

  const lens = lenses.find((l) => l.id === Number(draft?.lens_id));
  const apertures = (halfStops ? [...FULL, ...HALF].sort((a, b) => a - b) : FULL)
    .filter((a) => !lens?.max_aperture || a >= lens.max_aperture - 0.05);

  const save = async () => {
    const d = draft;
    const body = {
      number: Number(d.number) || nextNumber,
      lens_id: d.lens_id ? Number(d.lens_id) : null,
      aperture: d.aperture ?? null,
      shutter: d.shutter || null,
      exposure_comp: d.exposure_comp || null,
      notes: d.notes?.trim() || null,
    };
    if (editing) {
      body.taken_at = d.taken_at || editing.taken_at || null;
      body.lat = d.lat ?? null; body.lng = d.lng ?? null;
      if (editing.id && !editing.client_id) await enqueue('PATCH', `/api/frames/${editing.id}`, body);
      else await enqueue('POST', `/api/rolls/${rollId}/frames`, { ...body, client_id: editing.client_id });
    } else {
      body.taken_at = d.taken_at || nowLocal();
      const p = d.manualGps ? { lat: d.lat, lng: d.lng } : useGps ? geo.pos : null;
      body.lat = p?.lat ?? null; body.lng = p?.lng ?? null;
      await enqueue('POST', `/api/rolls/${rollId}/frames`, { ...body, client_id: clientId() });
    }
    clearTimeout(flashTimer.current);
    setFlash(`Frame ${body.number} saved`);
    flashTimer.current = setTimeout(() => setFlash(null), 1500);
    const q = await pendingQueue();
    const list = applyQueue(roll.frames, q, rollId);
    newDraft(list);
    if (navigator.vibrate) navigator.vibrate(15);
  };

  const remove = async () => {
    if (editing.client_id) await enqueue('DELETE', `/api/frames/by-client/${editing.client_id}`);
    else await enqueue('DELETE', `/api/frames/${editing.id}`);
    newDraft(frames.filter((f) => f !== editing));
  };

  const edit = (f) => {
    setEditing(f);
    setShowMore(true);
    setDraft({ ...f, notes: f.notes || '', taken_at: f.taken_at || '', manualGps: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (error && !roll) return <ErrorBox error={error} />;
  if (!roll || !draft) return <p className="muted">Loading…</p>;
  if (roll.status !== 'loaded') {
    return (
      <div className="logger stack">
        <h1>{roll.code || 'Roll'} · {stockName(roll)}</h1>
        <p className="notice">This roll is {roll.status.replace('_', ' ')}, not loaded. You can still edit frames on the <a href={`#/rolls/${roll.id}?tab=frames`}>roll page</a>.</p>
      </div>
    );
  }

  const over = roll.exposures && draft.number > roll.exposures;

  return (
    <div className="logger">
      <div className="row spread">
        <div>
          <div className="muted small"><a href={`#/rolls/${roll.id}`} className="mono">{roll.code}</a> · {roll.camera_name}</div>
          <h2 style={{ margin: 0 }}>{stockName(roll)}</h2>
          <div className="muted small">{isoLabel(roll)}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="muted small">{editing ? 'Editing frame' : 'Frame'}</div>
          <div className="frame-no">{draft.number}</div>
          <div className="muted small">{frames.length} / {roll.exposures ?? '?'} logged</div>
        </div>
      </div>

      {over && !editing && <p className="notice small" style={{ marginTop: '.5rem' }}>Past {roll.exposures} exposures. Bonus frame?</p>}

      <div className="section-label">Lens</div>
      <div className="pad" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
        {lenses.map((l) => (
          <button key={l.id} className={Number(draft.lens_id) === l.id ? 'on' : ''} onClick={() => set('lens_id', l.id)}>{l.name}</button>
        ))}
        {lenses.length === 0 && <span className="muted small">No lenses yet. <a href="#/gear?tab=lenses">Add one</a></span>}
      </div>

      <div className="row spread"><div className="section-label">Aperture</div>
        <label className="check small"><input type="checkbox" checked={halfStops} onChange={(e) => { setHalfStops(e.target.checked); localStorage.setItem('halfStops', e.target.checked ? '1' : '0'); }} /> ½ stops</label>
      </div>
      <div className="pad">
        {apertures.map((a) => (
          <button key={a} className={`${draft.aperture === a ? 'on' : ''} ${HALF.includes(a) ? 'half' : ''}`} onClick={() => toggle('aperture', a)}>f/{a}</button>
        ))}
      </div>

      <div className="section-label">Shutter</div>
      <div className="pad">
        {SHUTTERS.map((s) => (
          <button key={s} className={draft.shutter === s ? 'on' : ''} onClick={() => toggle('shutter', s)}>{s.includes('/') || s === 'B' ? s : `${s}″`}</button>
        ))}
      </div>

      <div className="section-label">Note</div>
      <textarea value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="What, where, why…" style={{ minHeight: 56 }} />

      <button className="ghost small" style={{ marginTop: '.5rem', padding: '.25rem 0' }} onClick={() => setShowMore(!showMore)}>
        {showMore ? '▾' : '▸'} Exposure comp, time, location, frame number
      </button>
      {showMore && (
        <div className="stack card" style={{ marginTop: '.25rem' }}>
          <div className="stepper">
            <span className="muted small grow">Exposure comp.</span>
            <button onClick={() => set('exposure_comp', Math.max(-3, Math.round(((draft.exposure_comp || 0) - 1 / 3) * 3) / 3))}>−</button>
            <output>{draft.exposure_comp ? `${draft.exposure_comp > 0 ? '+' : ''}${(+draft.exposure_comp).toFixed(1)}` : '±0'}</output>
            <button onClick={() => set('exposure_comp', Math.min(3, Math.round(((draft.exposure_comp || 0) + 1 / 3) * 3) / 3))}>+</button>
          </div>
          <div className="form-grid">
            <label>Frame number<input type="number" inputMode="numeric" value={draft.number} onChange={(e) => set('number', e.target.value)} /></label>
            <label>Taken at {!editing && <span>(blank = now)</span>}
              <input type="datetime-local" step="1" value={draft.taken_at || ''} onChange={(e) => set('taken_at', e.target.value)} />
            </label>
            <label>Shutter (other)<input value={draft.shutter || ''} placeholder="e.g. 1/90" onChange={(e) => set('shutter', e.target.value)} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={useGps} onChange={(e) => { setUseGps(e.target.checked); localStorage.setItem('useGps', e.target.checked ? '1' : '0'); }} /> Record location</label>
          {!editing && !draft.manualGps && useGps && (
            <div className="muted small">
              {geo.pos ? `GPS ${geo.pos.lat}, ${geo.pos.lng} (±${geo.pos.acc} m)` : geo.err ? `GPS: ${geo.err}` : 'Waiting for GPS…'}
              {' '}<button className="ghost small" onClick={() => setDraft((d) => ({ ...d, manualGps: true, lat: geo.pos?.lat ?? null, lng: geo.pos?.lng ?? null }))}>Edit</button>
            </div>
          )}
          {(editing || draft.manualGps) && (
            <div className="form-grid">
              <label>Latitude<input type="number" step="any" inputMode="decimal" value={draft.lat ?? ''} onChange={(e) => set('lat', e.target.value === '' ? null : Number(e.target.value))} /></label>
              <label>Longitude<input type="number" step="any" inputMode="decimal" value={draft.lng ?? ''} onChange={(e) => set('lng', e.target.value === '' ? null : Number(e.target.value))} /></label>
            </div>
          )}
        </div>
      )}

      <div className="sticky-bottom">
        {flash && <div className="badge green" style={{ marginBottom: '.5rem' }}>{flash}</div>}
        {editing ? (
          <div className="row">
            <button className="danger" onClick={remove}>Delete</button>
            <button onClick={() => newDraft()}>Cancel</button>
            <button className="primary grow big" style={{ width: 'auto' }} onClick={save}>Save frame {draft.number}</button>
          </div>
        ) : (
          <button className="primary big" onClick={save}>Save frame {draft.number} → next</button>
        )}
      </div>

      <h3 style={{ marginTop: '1.25rem' }}>Logged</h3>
      <ul className="frame-list">
        {[...frames].reverse().map((f) => (
          <li key={f.client_id || f.id} onClick={() => edit(f)}>
            <span className="n">{f.number}</span>
            <span className="grow">
              {[f.aperture && `f/${f.aperture}`, f.shutter, lenses.find((l) => l.id === f.lens_id)?.name].filter(Boolean).join(' · ') || <span className="muted">no settings</span>}
              {f.notes && <div className="muted small">{f.notes}</div>}
            </span>
            <span className="muted small">{dateTime(f.taken_at).slice(11)}{f.pending && ' ⟳'}</span>
          </li>
        ))}
        {frames.length === 0 && <li className="muted">Nothing logged yet.</li>}
      </ul>

      <div style={{ margin: '1.5rem 0' }}>
        <button style={{ width: '100%' }} onClick={() => setFinishing(true)}>Finish roll</button>
      </div>

      {finishing && (
        <Modal title={`Finish ${roll.code}?`} onClose={() => setFinishing(false)}>
          <p>{frames.length} frame{frames.length === 1 ? '' : 's'} logged. The roll moves to exposed.</p>
          <button className="primary big" onClick={async () => {
            await enqueue('POST', `/api/rolls/${rollId}/status`, { to: 'exposed', date: nowLocal() }, { wait: true });
            go('/');
          }}>Finish roll</button>
        </Modal>
      )}
    </div>
  );
}
