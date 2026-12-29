import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, enqueue, pendingQueue, onQueueChange, clientId } from '../api.js';
import { DateTime, ErrorBox, PageHead, Skeleton } from '../ui.jsx';
import Icon from '../icons.jsx';
import Canister from '../canister.jsx';
import { CompLine, Dial, FrameScale, Other, readAperture, readShutter } from '../scales.jsx';
import { finishRoll } from '../next.jsx';
import { rollsIn } from './Cameras.jsx';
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

const seconds = (s) => { const [a, b = 1] = s.split('/').map(Number); return a / b || Infinity; }; // B is as long as you like
const shutterText = (s) => (s.includes('/') || !/^\d/.test(s) ? s : `${s}″`); // whole seconds are marked, as on a camera
/** A dial's values in order, starting with none. Values that aren't usual stops get a place of their own. */
const dialOf = (usual, more, order, text) => [[null, '–', 'Not set'],
  ...[...new Set([...usual, ...more.filter(Boolean)])].sort((a, b) => order(a) - order(b)).map((v) => [v, text(v)])];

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
  const [typed, setTyped] = useState({ aperture: [], shutter: [] }); // values from Other… stay on the dials for this roll
  const [halfStops, setHalfStops] = useState(() => pref('halfStops', false));
  const [useGps, setUseGps] = useState(() => pref('useGps', !window.glassine?.desktop));
  const [showMore, setShowMore] = useState(false);
  const [flash, setFlash] = useState(null);
  const geo = useGeo(useGps);
  const flashTimer = useRef();
  const [cams, setCams] = useState(null); // null until they're here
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
    get('/api/cameras/loaded').then((c) => setCams(c.filter((x) => rollsIn(x).some((r) => r.log_mode !== 'roll_only' || r.id === rollId)))).catch(() => setCams([]));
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

  const camera = cams?.find((c) => rollsIn(c).some((r) => r.id === rollId));
  /** What the next frame starts from: the settings of the last one on this roll. The lens is the camera's, so it may have changed on another back. */
  const carry = useCallback((last) => {
    const out = last ? Object.fromEntries(CARRY.map((k) => [k, last[k] ?? null])) : { lens_id: roll?.camera?.default_lens_id ?? null, aperture: null, shutter: null };
    const at = (f) => String(f?.taken_at ?? '').replace(' ', 'T');
    const other = camera?.backs && rollsIn(camera).filter((r) => r.id !== rollId && r.last_frame).map((r) => r.last_frame).sort((a, b) => (at(a) < at(b) ? 1 : -1))[0];
    return other && at(other) > at(last) ? { ...out, lens_id: other.lens_id ?? out.lens_id } : out;
  }, [camera, roll, rollId]);

  // Start a fresh draft carrying over the previous frame's lens/aperture/shutter.
  const newDraft = useCallback((list = frames) => {
    const last = list[list.length - 1];
    const base = carry(last);
    setEditing(null); setTwice(null);
    setDraft({ ...base, focus: '', exposure_mode: last?.exposure_mode ?? null, number: list.reduce((m, f) => Math.max(m, f.number), 0) + 1, exposure_comp: null, notes: '', taken_at: '', manualGps: false, lat: null, lng: null });
  }, [frames, carry]);

  useEffect(() => { if (roll && cams && !draft) newDraft(); }, [roll, cams, draft, newDraft]);

  /**
   * One tap, one frame: next number, the time, and the previous frame's lens, aperture and shutter
   * marked as assumed. Saved before anything slow; a location that arrives later is added then.
   */
  const quickShot = async () => {
    const t = top.current;
    const number = Math.max(t.last, nextNumber - 1) + 1; // a ref, so fast taps can't share a number
    t.last = number;
    const prev = [...frames, ...(t.prev ? [t.prev] : [])].filter((f) => f.number < number).sort((a, b) => a.number - b.number).at(-1);
    const carried = carry(prev);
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

  const lens = lenses.find((l) => l.id === Number(draft?.lens_id));
  const own = lens?.apertures?.split(',').map(Number); // a lens with stops of its own
  const apertures = own ?? (halfStops ? [...FULL, ...HALF].sort((a, b) => a - b) : FULL)
    .filter((a) => !lens?.max_aperture || a >= lens.max_aperture - 0.05);
  // Off the usual list: the ones typed for this roll before, and the one set now.
  const odd = (k, usual) => [...typed[k], ...frames.map((f) => f[k]).filter((v) => !usual.includes(v)), draft?.[k]];
  const stops = dialOf(apertures, odd('aperture', [...FULL, ...HALF]), (a) => a, (a) => `f/${a}`);
  const speeds = dialOf(SHUTTERS, odd('shutter', SHUTTERS), (s) => -seconds(s), shutterText);
  const type = (k) => (v) => { setTyped((t) => ({ ...t, [k]: [...t[k], v] })); set(k, v); };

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
      <PageHead title="Log a frame" sub={<><a href={`#/rolls/${roll.id}`}>{stockName(roll)}</a>, {[roll.code, isoLabel(roll), roll.camera_name].filter(Boolean).join(', ')}</>}>
        {cams.length > 1 && (
          <div className="chips" role="group" aria-label="Camera">
            {cams.map((c) => <button key={c.id} className={c === camera ? 'on' : ''} aria-pressed={c === camera} onClick={() => go(`/log/${c.roll.id}`)}>{c.name}</button>)}
          </div>
        )}
      </PageHead>
      {camera?.backs && rollsIn(camera).length > 1 ? (
        <div className="chips backs-row" role="group" aria-label="Film back">
          {rollsIn(camera).map((r) => (
            <button key={r.id} className={r.id === rollId ? 'on' : ''} aria-pressed={r.id === rollId} onClick={() => go(`/log/${r.id}`)}>
              Back {r.back} <span className="muted">{stockName(r)}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="log">
        <section className={`finder corners ${editing?.photo ? 'photo' : ''}`}>
          {editing?.photo && editing.id && <img src={`/api/frames/${editing.id}/photo?v=${encodeURIComponent(editing.photo)}`} alt={`Reference photo for frame ${editing.number}`} />}
          <div className="finder-top">
            <span>{editing ? 'Editing frame' : twice ? 'Another exposure on frame' : 'Next frame'}</span>
            <Canister film={roll} format={roll.format} size={92} />
          </div>
          <div className="huge num">{twice || draft.number}</div>
          <p className="reading num">{[draft.aperture && `f/${draft.aperture}`, draft.shutter && shutterText(draft.shutter), draft.exposure_comp && `${draft.exposure_comp > 0 ? '+' : ''}${(+draft.exposure_comp).toFixed(1)} EV`].filter(Boolean).join('   ') || 'No settings yet'}</p>
        </section>
        <CompLine value={draft.exposure_comp} onChange={(v) => set('exposure_comp', v)} />
        <section className="log-fields">
          <GearPicker label="Lens" kind="lenses" list={lenses} value={draft.lens_id ?? ''} empty="Type a lens, e.g. Nikkor 50mm f/1.8"
            onAdded={(l) => setLenses((x) => [...x, l])} onChange={(v) => set('lens_id', v || null)} />
          <label>Focus distance (m)<input value={draft.focus || ''} placeholder="e.g. 1.5 or ∞" onChange={(e) => set('focus', e.target.value)} /></label>
          <label>Exposure mode<select value={draft.exposure_mode || ''} onChange={(e) => set('exposure_mode', e.target.value || null)}>
            <option value="">—</option>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Note<textarea value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="What, where, why…" rows={2} /></label>
        </section>
      </div>

      <div className="dials">
        <div>
          <div className="row spread"><h3>Aperture</h3>
            <div className="row">
              {!own && <label className="check"><input type="checkbox" checked={halfStops} onChange={(e) => { setHalfStops(e.target.checked); localStorage.setItem('halfStops', e.target.checked ? '1' : '0'); }} /> Half stops</label>}
              <Other what="aperture" read={readAperture} placeholder="e.g. 3.5" wrong="Type a number, such as 3.5." onPick={type('aperture')} />
            </div>
          </div>
          <Dial label="Aperture" options={stops} value={draft.aperture ?? null} onChange={(v) => set('aperture', v)} />
        </div>
        <div>
          <div className="row spread"><h3>Shutter</h3>
            <Other what="shutter speed" read={readShutter} placeholder="e.g. 1/50" wrong="Type a speed such as 1/50, or seconds such as 3." onPick={type('shutter')} />
          </div>
          <Dial label="Shutter" options={speeds} value={draft.shutter || null} onChange={(v) => set('shutter', v)} />
        </div>
      </div>

      <div className="log-do">
        <ErrorBox error={error} />
        {over && !editing && <div className="notice row spread"><span>Past {roll.exposures} exposures. Bonus frame?</span><button onClick={finish}>Finish roll</button></div>}
        <div className="row">
          {twice ? (
            <><button className="primary big" onClick={save}>Add to frame {twice}</button><button onClick={() => setTwice(null)}>Cancel</button></>
          ) : editing ? (
            <><button className="primary big" onClick={save}>Save frame {draft.number}</button><button onClick={() => newDraft()}>Cancel</button><button className="danger" onClick={remove}>Delete</button></>
          ) : (
            <>
              <button className="primary big" onClick={save}>Save frame {draft.number}</button>
              <button onClick={quickShot} title="One tap logs the next frame with the last lens, aperture and shutter">Quick Shot</button>
              {frames.length > 0 && <button onClick={() => { setTwice(frames.at(-1).number); setUndo(null); }}>Double exposure on frame {frames.at(-1).number}</button>}
            </>
          )}
          <span className="grow" />
          <button onClick={finish}>Finish roll</button>
        </div>
        <div className="row log-said" aria-live="polite">
          {undo && !editing && !twice ? <><span>Frame {undo.number} logged{undo.assumed ? ', settings assumed' : ''}</span><button onClick={undoQuick}>Undo</button></>
            : flash ? <span role="status">{flash}</span>
              : <span className="muted">Quick Shot logs the next frame with the last lens, aperture and shutter.</span>}
        </div>
      </div>

      <section className="bed neg-bed" aria-label="Logged frames">
        <div className="neg-head"><FrameScale done={logged} total={roll.exposures} /><span className="muted num">{logged} logged{left != null && `, ${left > 0 ? `${left} left` : left ? `${-left} extra` : 'full'}`}</span></div>
        {frames.length > 0 && (
          <div className={`neg ${roll.stock_type}`}>
            <div className="holes" />
            <ul>
              {[...frames].reverse().map((f) => (
                <li key={f.client_id || f.id}>
                  <button type="button" onClick={() => edit(f)} aria-label={`Edit frame ${f.number}`}>
                    <b className="num">{f.number}</b>{f.pending && <Icon name="sync" size={14} label="Waiting to sync" />}
                    <span className="num"><Settings f={f} lensName={lenses.find((l) => l.id === f.lens_id)?.name} /></span>
                    <span className="num">{[dateTime(f.taken_at).slice(11), f.exposures && `${f.exposures.length + 1} exposures`].filter(Boolean).join(', ')}</span>
                    {f.notes && <span className="neg-note">{f.notes}</span>}
                  </button>
                  {f.assumed && <button type="button" className="confirm" onClick={() => confirmFrame(f)}>Confirm settings</button>}
                </li>
              ))}
            </ul>
            <div className="holes" />
          </div>
        )}
      </section>

      <div>
        <button aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>{showMore ? 'Hide' : 'Show'} frame number, time and location</button>
        {showMore && (
          <div className="stack" style={{ marginTop: 16 }}>
            <div className="form-grid">
              <label>Frame number<input type="number" inputMode="numeric" value={draft.number} onChange={(e) => set('number', e.target.value)} /></label>
              <DateTime label={editing ? 'Taken at' : 'Taken at (blank = now)'} value={draft.taken_at} onChange={(x) => set('taken_at', x)} />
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
    </div>
  );
}
