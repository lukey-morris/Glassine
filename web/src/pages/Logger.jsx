import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, enqueue, pendingQueue, onQueueChange, clientId } from '../api.js';
import { ErrorBox, PageHead, Skeleton, Ticks } from '../ui.jsx';
import Icon from '../icons.jsx';
import { finishRoll } from '../next.jsx';
import GearPicker from '../picker.jsx';
import { focusText } from '../Exposures.jsx';
import { stockName, isoLabel, nowLocal, dateTime, isAssumed, STATUS_LABEL, MODE_LABEL } from '../format.js';
import { go } from '../router.js';

const FULL = [1, 1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22, 32];
const HALF = [1.2, 1.7, 2.4, 3.3, 4.8, 6.7, 9.5, 13, 19, 27];
const SHUTTERS = ['B', '30', '15', '8', '4', '2', '1', '1/2', '1/4', '1/8', '1/15', '1/30', '1/60', '1/125', '1/250', '1/500', '1/1000', '1/2000', '1/4000'];
const FOCUS = /^\s*(\d+([.,]\d+)?|[.,]\d+)\s*(m|cm|ft|feet|')?\s*$|^\s*(∞|inf|infinity)\s*$/i; // what the server accepts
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
    } else if (q.method === 'PATCH' && q.url.startsWith('/api/frames/by-client/')) {
      const cid = q.url.split('/').pop();
      out = out.map((f) => (f.client_id === cid ? { ...f, ...q.body, pending: true } : f));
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
      (p) => { setPos({ at: p.timestamp, lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }); setErr(null); },
      (e) => setErr(e.message || 'Location unavailable'),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return { pos, err };
}

/** Aperture, shutter and lens. Values Quick Shot carried over are marked "assumed". */
export function Settings({ f, lensName }) {
  const parts = [['aperture', f.aperture && `f/${f.aperture}`], ['shutter', f.shutter], ['lens_id', lensName]].filter(([, v]) => v);
  if (!parts.length) return <span className="muted">no settings</span>;
  return (
    <>
      {parts.map(([k, v], i) => <span key={k}>{i ? ' · ' : ''}<span className={isAssumed(f, k) ? 'assumed' : ''}>{v}</span></span>)}
      {f.assumed && <span className="badge assumed-badge" title="Carried over from the frame before. Confirm it or edit the frame.">assumed</span>}
    </>
  );
}

export default function Logger({ id }) {
  const rollId = Number(id);
  const [roll, setRoll] = useState(null);
  const [lenses, setLenses] = useState([]);
  const [queue, setQueue] = useState([]);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [editing, setEditing] = useState(null); // frame being edited (else: new frame)
  const [twice, setTwice] = useState(null); // number of the frame getting another exposure
  const [halfStops, setHalfStops] = useState(() => pref('halfStops', false));
  const [useGps, setUseGps] = useState(() => pref('useGps', !window.glassine?.desktop));
  const [otherLens, setOtherLens] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [flash, setFlash] = useState(null);
  const geo = useGeo(useGps);
  const flashTimer = useRef();
  const [cams, setCams] = useState([]);
  // Frames made on this screen, so they're never missing between being sent and the next refresh.
  const [made, setMade] = useState([]);
  const [undo, setUndo] = useState(null); // the last Quick Shot: { client_id, number }
  const top = useRef({ removed: new Set(), last: 0, needGps: [] });

  const refresh = useCallback(async () => {
    try { setRoll(await get(`/api/rolls/${rollId}`)); setError(null); }
    catch (e) { setError(e); }
  }, [rollId]);

  useEffect(() => {
    refresh();
    get('/api/lenses').then(setLenses).catch(() => {});
    get('/api/cameras/loaded').then((c) => setCams(c.filter((x) => x.roll && x.roll.log_mode !== 'roll_only'))).catch(() => {});
    pendingQueue().then(setQueue);
    return onQueueChange((q) => {
      setQueue(q);
      if (!q.some((i) => i.url.includes('/frames'))) refresh();
    });
  }, [refresh]);

  const merge = useCallback((q, extra = []) => {
    if (!roll) return [];
    const out = applyQueue(roll.frames, q, rollId).filter((f) => !top.current.removed.has(f.client_id));
    for (const m of [...made, ...extra]) {
      if (!top.current.removed.has(m.client_id) && !out.some((f) => f.client_id === m.client_id || f.number === m.number)) out.push(m);
    }
    return out.sort((a, b) => a.number - b.number);
  }, [roll, rollId, made]);
  const frames = useMemo(() => merge(queue), [merge, queue]);
  const nextNumber = frames.reduce((m, f) => Math.max(m, f.number), 0) + 1;

  // Start a fresh draft carrying over the previous frame's lens/aperture/shutter.
  const newDraft = useCallback((list = frames) => {
    const last = list[list.length - 1];
    const base = last ? Object.fromEntries(CARRY.map((k) => [k, last[k] ?? null])) : { lens_id: roll?.camera?.default_lens_id ?? null, aperture: null, shutter: null };
    setEditing(null); setTwice(null);
    setDraft({ ...base, focus: '', exposure_mode: last?.exposure_mode ?? null, number: list.reduce((m, f) => Math.max(m, f.number), 0) + 1, exposure_comp: null, notes: '', taken_at: '', manualGps: false, lat: null, lng: null });
  }, [frames, roll]);

  useEffect(() => { if (roll && !draft) newDraft(); }, [roll, draft, newDraft]);

  /**
   * One tap, one frame: next number, the time, and the previous frame's lens, aperture and shutter
   * marked as assumed. Saved before anything slow; a location that arrives later is added then.
   */
  const quickShot = async () => {
    const t = top.current;
    const number = Math.max(t.last, nextNumber - 1) + 1; // a ref, so fast taps can't share a number
    t.last = number;
    const prev = [...frames, ...(t.prev ? [t.prev] : [])].filter((f) => f.number < number).sort((a, b) => a.number - b.number).at(-1);
    const carried = prev ? Object.fromEntries(CARRY.map((k) => [k, prev[k] ?? null])) : { lens_id: roll.camera?.default_lens_id ?? null, aperture: null, shutter: null };
    const pos = useGps && geo.pos && Date.now() - geo.pos.at < 5 * 60000 ? geo.pos : null;
    const f = { ...carried, client_id: clientId(), number, taken_at: nowLocal(), lat: pos?.lat ?? null, lng: pos?.lng ?? null,
      assumed: CARRY.filter((k) => carried[k] != null).join(',') || null };
    t.prev = f;
    setMade((m) => [...m, f]);
    setUndo(f);
    if (useGps && !pos) t.needGps.push({ id: f.client_id, at: Date.now() });
    if (navigator.vibrate) navigator.vibrate(15);
    await enqueue('POST', `/api/rolls/${rollId}/frames`, f);
    setDraft((d) => (editing ? d : { ...d, number: t.last + 1, lens_id: d.lens_id ?? carried.lens_id }));
  };
  const undoQuick = async () => {
    const t = top.current;
    t.removed.add(undo.client_id);
    t.needGps = t.needGps.filter((x) => x.id !== undo.client_id);
    t.last = Math.min(t.last, undo.number - 1);
    t.prev = null;
    setMade((m) => m.filter((f) => f.client_id !== undo.client_id));
    setUndo(null);
    if (!editing) setDraft((d) => ({ ...d, number: undo.number }));
    await enqueue('DELETE', `/api/frames/by-client/${undo.client_id}`);
  };
  // Attach a location to Quick Shots taken just before the first fix.
  useEffect(() => {
    if (!geo.pos) return;
    const wait = top.current.needGps;
    top.current.needGps = [];
    for (const w of wait) if (Date.now() - w.at < 2 * 60000) enqueue('PATCH', `/api/frames/by-client/${w.id}`, { lat: geo.pos.lat, lng: geo.pos.lng });
  }, [geo.pos]);
  const confirmFrame = (f) => {
    if (f.id) enqueue('PATCH', `/api/frames/${f.id}`, { assumed: null });
    else enqueue('PATCH', `/api/frames/by-client/${f.client_id}`, { assumed: null });
  };

  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const toggle = (k, v) => setDraft((d) => ({ ...d, [k]: d[k] === v ? null : v }));

  const lens = lenses.find((l) => l.id === Number(draft?.lens_id));
  const own = lens?.apertures?.split(',').map(Number); // a lens with stops of its own
  const apertures = own ?? (halfStops ? [...FULL, ...HALF].sort((a, b) => a - b) : FULL)
    .filter((a) => !lens?.max_aperture || a >= lens.max_aperture - 0.05);

  const saved = (text) => {
    clearTimeout(flashTimer.current);
    setFlash(text);
    flashTimer.current = setTimeout(() => setFlash(null), 1500);
  };
  const save = async () => {
    const d = draft;
    const body = {
      number: Number(d.number) || nextNumber,
      lens_id: d.lens_id ? Number(d.lens_id) : null,
      aperture: d.aperture ?? null,
      shutter: d.shutter || null,
      exposure_comp: d.exposure_comp || null,
      focus: d.focus?.trim() || null,
      exposure_mode: d.exposure_mode || null,
      notes: d.notes?.trim() || null,
      assumed: null, // saved by hand, so no longer a guess
    };
    const cid = clientId();
    setError(null);
    if (body.focus && !FOCUS.test(body.focus)) return setError(new Error('Enter the focus distance in metres, e.g. 1.5, or ∞'));
    if (twice) {
      const { assumed, number, ...exposure } = body;
      const p = d.manualGps ? { lat: d.lat, lng: d.lng } : useGps ? geo.pos : null;
      await enqueue('POST', `/api/rolls/${rollId}/exposures`, { ...exposure, number: twice, client_id: cid, taken_at: d.taken_at || nowLocal(), lat: p?.lat ?? null, lng: p?.lng ?? null });
      saved(`Exposure added to frame ${twice}`);
      await refresh();
      return newDraft();
    }
    if (editing) {
      body.taken_at = d.taken_at || editing.taken_at || null;
      body.lat = d.lat ?? null; body.lng = d.lng ?? null;
      if (editing.id && !editing.client_id) await enqueue('PATCH', `/api/frames/${editing.id}`, body);
      else await enqueue('POST', `/api/rolls/${rollId}/frames`, { ...body, client_id: editing.client_id });
    } else {
      body.taken_at = d.taken_at || nowLocal();
      const p = d.manualGps ? { lat: d.lat, lng: d.lng } : useGps ? geo.pos : null;
      body.lat = p?.lat ?? null; body.lng = p?.lng ?? null;
      await enqueue('POST', `/api/rolls/${rollId}/frames`, { ...body, client_id: cid });
      setMade((m) => [...m, { ...body, client_id: cid }]);
      top.current.last = Math.max(top.current.last, body.number);
    }
    setUndo(null);
    saved(`Frame ${body.number} saved`);
    const q = await pendingQueue();
    newDraft(merge(q, editing ? [] : [{ ...body, client_id: cid }]));
    if (navigator.vibrate) navigator.vibrate(15);
    return undefined;
  };

  const remove = async () => {
    if (editing.client_id) top.current.removed.add(editing.client_id);
    top.current.last = 0; top.current.prev = null; setUndo(null);
    if (editing.client_id) await enqueue('DELETE', `/api/frames/by-client/${editing.client_id}`);
    else await enqueue('DELETE', `/api/frames/${editing.id}`);
    newDraft(frames.filter((f) => f !== editing));
  };

  const edit = (f) => {
    setEditing(f); setTwice(null);
    setShowMore(true);
    setDraft({ ...f, focus: focusText(f.focus), notes: f.notes || '', taken_at: f.taken_at || '', manualGps: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (error && !roll) return <ErrorBox error={error} />;
  if (!roll || !draft) return <Skeleton />;
  if (roll.status !== 'loaded') {
    return (
      <div className="stack">
        <h1>{roll.code || 'Roll'} · {stockName(roll)}</h1>
        <p className="notice">This roll is {STATUS_LABEL[roll.status].toLowerCase()}, not loaded. You can still edit frames on the <a href={`#/rolls/${roll.id}?tab=frames`}>roll page</a>.</p>
      </div>
    );
  }

  localStorage.setItem('lastCamera', roll.camera_id ?? '');
  const over = roll.exposures && draft.number > roll.exposures;

  const logged = frames.length;
  const left = roll.exposures == null ? null : roll.exposures - logged;
  const finish = async () => { await finishRoll(roll); go('/'); };
  return (
    <div className="page">
      <PageHead title="Log a frame">
        {cams.length > 1 && (
          <div className="chips" role="group" aria-label="Camera">
            {cams.map((c) => <button key={c.id} className={c.roll.id === rollId ? 'on' : ''} aria-pressed={c.roll.id === rollId} onClick={() => go(`/log/${c.roll.id}`)}>{c.name}</button>)}
          </div>
        )}
      </PageHead>
      <div className="log">
        <section className="card log-now">
          <div>
            <h2><a href={`#/rolls/${roll.id}`} style={{ textDecoration: 'none' }}>{stockName(roll)}</a></h2>
            <div className="muted small"><span className="mono">{roll.code}</span> · {isoLabel(roll)} · {roll.camera_name}</div>
          </div>
          <div>
            <div className="lbl">{editing ? 'Editing frame' : twice ? 'Another exposure on frame' : 'Next frame'}</div>
            <div className="frame-no">{twice || draft.number}</div>
            <Ticks done={logged} total={roll.exposures} />
            <div className="row spread muted small" style={{ marginTop: 8 }}>
              <span>{logged} logged</span>{left != null && <span>{left > 0 ? `${left} left` : left ? `${-left} extra` : 'Full'}</span>}
            </div>
          </div>
          {over && !editing && <div className="notice small row spread"><span>Past {roll.exposures} exposures. Bonus frame?</span><button className="pill" onClick={finish}>Finish roll</button></div>}
          {!editing && !twice && (
            <div>
              <button className="primary quick-btn" onClick={quickShot}>Quick Shot <span className="small">frame {Math.max(top.current.last, nextNumber - 1) + 1}, same settings</span></button>
              <div className="row spread small" style={{ minHeight: 44, marginTop: 8 }} aria-live="polite">
                {undo ? <><span>Frame {undo.number} logged{undo.assumed ? ', settings assumed' : ''}</span><button className="pill" onClick={undoQuick}>Undo</button></>
                  : <span className="muted">One tap logs the next frame with the last lens, aperture and shutter.</span>}
              </div>
              {frames.length > 0 && <button className="ghost small" style={{ padding: 0 }} onClick={() => { setTwice(frames.at(-1).number); setUndo(null); }}><Icon name="plus" size={18} />Double exposure on frame {frames.at(-1).number}</button>}
            </div>
          )}
          <div>
            <h3 className="section-label">Logged</h3>
            <ul className="frame-list">
              {[...frames].reverse().map((f) => (
                <li key={f.client_id || f.id} onClick={() => edit(f)}>
                  <span className="n">{f.number}</span>
                  <span className="grow">
                    <Settings f={f} lensName={lenses.find((l) => l.id === f.lens_id)?.name} />
                    {f.assumed && <button className="linkish small confirm" onClick={(e) => { e.stopPropagation(); confirmFrame(f); }}>Confirm</button>}
                    {f.exposures && <span className="badge" style={{ marginLeft: 6 }}>{f.exposures.length + 1} exposures</span>}
                    {f.notes && <div className="muted small">{f.notes}</div>}
                  </span>
                  <span className="muted small row" style={{ flexWrap: 'nowrap', gap: 4 }}>{dateTime(f.taken_at).slice(11)}{f.pending && <Icon name="sync" size={14} label="Waiting to sync" />}</span>
                </li>
              ))}
              {frames.length === 0 && <li className="muted" style={{ cursor: 'default' }}>Nothing logged yet.</li>}
            </ul>
          </div>
          <button style={{ marginTop: 'auto' }} onClick={finish}>Finish roll</button>
        </section>

        <section className="card log-set">
          <div>
            <h3 className="section-label">Lens</h3>
            <div className="pad wide-pad">
              {lenses.map((l) => (
                <button key={l.id} className={Number(draft.lens_id) === l.id ? 'on' : ''} aria-pressed={Number(draft.lens_id) === l.id} onClick={() => set('lens_id', l.id)}>{l.name}</button>
              ))}
              <button aria-expanded={otherLens} onClick={() => setOtherLens(!otherLens)}>Other lens</button>
            </div>
            {otherLens && (
              <div style={{ marginTop: 8 }}><GearPicker kind="lenses" list={lenses} value={draft.lens_id ?? ''} empty="Type a lens, e.g. Nikkor 50mm f/1.8"
                onAdded={(l) => setLenses((x) => [...x, l])} onChange={(v) => { set('lens_id', v || null); setOtherLens(false); }} /></div>
            )}
          </div>
          <div>
            <div className="row spread" style={{ marginBottom: 4 }}><h3 className="lbl">Aperture</h3>
              {!own && <label className="check small"><input type="checkbox" checked={halfStops} onChange={(e) => { setHalfStops(e.target.checked); localStorage.setItem('halfStops', e.target.checked ? '1' : '0'); }} /> Half stops</label>}
            </div>
            <div className="pad">
              {apertures.map((a) => (
                <button key={a} className={`${draft.aperture === a ? 'on' : ''} ${!own && HALF.includes(a) ? 'half' : ''}`} aria-pressed={draft.aperture === a} onClick={() => toggle('aperture', a)}>f/{a}</button>
              ))}
            </div>
          </div>
          <div>
            <h3 className="section-label">Shutter</h3>
            <div className="pad">
              {SHUTTERS.map((s) => (
                <button key={s} className={draft.shutter === s ? 'on' : ''} aria-pressed={draft.shutter === s} onClick={() => toggle('shutter', s)}>{s.includes('/') || s === 'B' ? s : `${s}″`}</button>
              ))}
            </div>
          </div>
          <label><span className="lbl">Note</span>
            <textarea value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="What, where, why…" style={{ minHeight: 56 }} />
          </label>
          <div>
            <button className="ghost small" style={{ padding: 0 }} aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>
              <Icon name={showMore ? 'down' : 'right'} size={18} />Exposure comp, focus, mode, time, location, frame number
            </button>
            {showMore && (
              <div className="stack card" style={{ marginTop: 8 }}>
                <div className="stepper">
                  <span className="muted small grow">Exposure comp.</span>
                  <button onClick={() => set('exposure_comp', Math.max(-3, Math.round(((draft.exposure_comp || 0) - 1 / 3) * 3) / 3))} aria-label="Less exposure"><Icon name="minus" size={18} /></button>
                  <output>{draft.exposure_comp ? `${draft.exposure_comp > 0 ? '+' : ''}${(+draft.exposure_comp).toFixed(1)}` : '±0'}</output>
                  <button onClick={() => set('exposure_comp', Math.min(3, Math.round(((draft.exposure_comp || 0) + 1 / 3) * 3) / 3))} aria-label="More exposure"><Icon name="plus" size={18} /></button>
                </div>
                <div className="form-grid">
                  <label>Focus distance (m)<input value={draft.focus || ''} placeholder="e.g. 1.5 or ∞" onChange={(e) => set('focus', e.target.value)} /></label>
                  <label>Exposure mode<select value={draft.exposure_mode || ''} onChange={(e) => set('exposure_mode', e.target.value || null)}>
                    <option value="">—</option>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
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
                    {' '}<button className="linkish small" onClick={() => setDraft((d) => ({ ...d, manualGps: true, lat: geo.pos?.lat ?? null, lng: geo.pos?.lng ?? null }))}>Edit</button>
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
          </div>
          <div className="sticky-bottom">
            {flash && <div className="badge green" style={{ marginBottom: 8 }} role="status">{flash}</div>}
            <ErrorBox error={error} />
            {twice ? (
              <div className="row">
                <button onClick={() => setTwice(null)}>Cancel</button>
                <button className="primary grow" onClick={save}>Add to frame {twice}</button>
              </div>
            ) : editing ? (
              <div className="row">
                <button className="danger" onClick={remove}>Delete</button>
                <button onClick={() => newDraft()}>Cancel</button>
                <button className="primary grow" onClick={save}>Save frame {draft.number}</button>
              </div>
            ) : (
              <button className="primary big" onClick={save}>Save frame {draft.number}</button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
