import { useEffect, useState } from 'react';
import { get, post, enqueue } from '../api.js';
import { useLoad, Loading, Modal, ErrorBox, ExpiryBadge } from '../ui.jsx';
import GearPicker from '../picker.jsx';
import { Reminders } from '../reminders.jsx';
import { stockName, isoLabel, FORMAT_LABEL, nowLocal } from '../format.js';
import { go } from '../router.js';

export default function Cameras() {
  const state = useLoad(async () => {
    const cams = await get('/api/cameras/loaded');
    // Warm the offline cache for everything the logger needs.
    get('/api/lenses').catch(() => {});
    for (const c of cams) if (c.roll) get(`/api/rolls/${c.roll.id}`).catch(() => {});
    return cams;
  });
  const parked = useLoad(async () => (await get('/api/rolls?status=loaded')).filter((r) => !r.camera_id));
  const reload = () => { state.reload(); parked.reload(); };
  const [moving, setMoving] = useState(null);
  const [loading, setLoading] = useState(null);
  const [finishing, setFinishing] = useState(null);

  return (
    <div className="stack">
      <div className="row spread"><h1>What's loaded</h1></div>
      <Reminders />
      <Loading state={state}>
        {(cams) => cams.length === 0 ? (
          <div className="card">
            <p>No cameras yet.</p>
            <a className="btn primary" href="#/gear?tab=cameras">Add a camera</a>
          </div>
        ) : (
          <div className="cards">
            {cams.map((c) => (
              <div className="card stack" key={c.id}>
                <div className="row spread">
                  <h2>{c.name}</h2>
                  <span className="badge">{FORMAT_LABEL[c.format]}</span>
                </div>
                {c.roll ? (
                  <>
                    <div>
                      <a href={`#/rolls/${c.roll.id}`} style={{ fontSize: '1.05rem' }}>{stockName(c.roll)}</a>
                      <div className="muted small">
                        <span className="mono">{c.roll.code}</span> · {isoLabel(c.roll)} · {c.days_loaded === 0 ? 'loaded today' : `${c.days_loaded} day${c.days_loaded === 1 ? '' : 's'} loaded`}
                      </div>
                      <div style={{ marginTop: '.4rem' }}>{c.roll.log_mode === 'roll_only' ? <span className="muted">Whole roll only, frames aren't logged</span> : <>
                        <strong>{c.roll.frame_count}</strong><span className="muted"> / {c.roll.exposures ?? '?'} frames logged</span></>}
                      </div>
                    </div>
                    <div className="row">
                      {c.roll.log_mode !== 'roll_only' && <button className="primary grow" onClick={() => go(`/log/${c.roll.id}`)}>Log frame</button>}
                      <button className={c.roll.log_mode === 'roll_only' ? 'primary grow' : ''} onClick={() => setFinishing(c)}>Finish roll</button>
                      <button onClick={() => setMoving(c.roll)}>Move…</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="muted" style={{ margin: 0 }}>Empty · {c.available_rolls} {FORMAT_LABEL[c.format]} roll{c.available_rolls === 1 ? '' : 's'} in stock</p>
                    <button className="primary" disabled={!c.available_rolls} onClick={() => setLoading(c)}>Load roll</button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Loading>
      {parked.data?.length > 0 && (
        <div className="card stack">
          <h2>Part-shot, not in a camera</h2>
          {parked.data.map((r) => (
            <div key={r.id} className="row spread">
              <span><a href={`#/rolls/${r.id}`}>{stockName(r)}</a> <span className="muted small"><span className="mono">{r.code}</span> · {r.frame_count} / {r.exposures ?? '?'} frames logged</span></span>
              <button onClick={() => setMoving(r)}>Load again…</button>
            </div>
          ))}
        </div>
      )}
      {moving && <MoveRollDialog roll={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); reload(); }} />}
      {loading && <LoadRollDialog camera={loading} onClose={() => setLoading(null)} onDone={() => { setLoading(null); reload(); }} />}
      {finishing && (
        <Modal title={`Finish ${finishing.roll.code}?`} onClose={() => setFinishing(null)}>
          <p>Marks the roll as exposed and frees up the {finishing.name}.</p>
          <button className="primary big" onClick={async () => {
            await enqueue('POST', `/api/rolls/${finishing.roll.id}/status`, { to: 'exposed', date: nowLocal() }, { wait: true });
            setFinishing(null);
            state.reload();
          }}>Finish roll</button>
        </Modal>
      )}
    </div>
  );
}

/** Move a part-shot roll to another camera, or take it out to finish later. */
export function MoveRollDialog({ roll, onClose, onDone }) {
  const cams = useLoad(() => get('/api/cameras/loaded', { cache: false }));
  const full = useLoad(() => get(`/api/rolls/${roll.id}`), [roll.id]);
  const [cam, setCam] = useState('');
  const [from, setFrom] = useState('');
  const [error, setError] = useState(null);
  const last = full.data ? full.data.frames.reduce((m, f) => Math.max(m, f.number), 0) : null;
  useEffect(() => { if (last != null) setFrom(String(last + 1)); }, [last]);
  const move = async (body) => {
    setError(null);
    try { await post(`/api/rolls/${roll.id}/move`, body); onDone(); } catch (e) { setError(e); }
  };
  const fits = (cams.data || []).filter((c) => c.format === roll.format && c.id !== roll.camera_id);
  return (
    <Modal title={`${roll.camera_id ? 'Move' : 'Load'} ${roll.code}`} onClose={onClose}>
      <div className="stack">
        {cams.data && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); move({ camera_id: Number(cam), start_frame: Number(from) }); }}>
            <GearPicker label={`Camera (${FORMAT_LABEL[roll.format]})`} kind="cameras" required list={fits} format={roll.format} fixedFormat
              disabled={(c) => c.roll && `has ${c.roll.code}`} value={cam} onChange={setCam} />
            <label>First frame in this camera<input type="number" min="1" required value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <p className="muted small" style={{ margin: 0 }}>Frames before this keep the camera they were shot with. If you wind past a few blank frames, count them too.</p>
            <button className="primary big" type="submit">{roll.camera_id ? 'Move roll' : 'Load roll'}</button>
          </form>
        )}
        <ErrorBox error={error} />
        {roll.camera_id && <button style={{ width: '100%' }} onClick={() => move({ camera_id: null })}>Just take it out for now</button>}
      </div>
    </Modal>
  );
}

export function LoadRollDialog({ camera, onClose, onDone }) {
  const rolls = useLoad(() => get(`/api/cameras/${camera.id}/loadable`), [camera.id]);
  const [pick, setPick] = useState(null);
  const [iso, setIso] = useState('');
  const [error, setError] = useState(null);

  const [moving, setMoving] = useState(null); // a part-shot roll goes back in without losing its frames
  const choose = (r) => { if (r.status === 'loaded') { setMoving(r); return; } setPick(r); setIso(String(r.expired?.suggested_iso ?? r.box_iso)); };

  const load = async () => {
    setError(null);
    try {
      const r = await post(`/api/rolls/${pick.id}/load`, { camera_id: camera.id, shot_iso: Number(iso) || pick.box_iso });
      onDone(r);
    } catch (e) { setError(e); }
  };

  if (moving) return <MoveRollDialog roll={moving} onClose={onClose} onDone={onDone} />;
  return (
    <Modal title={`Load ${camera.name}`} onClose={onClose}>
      {!pick ? (
        <Loading state={rolls}>
          {(list) => list.length === 0 ? <p className="muted">No {FORMAT_LABEL[camera.format]} rolls in stock.</p> : (
            <div className="stack">
              <p className="muted small" style={{ margin: 0 }}>Oldest expiry first.</p>
              {list.map((r) => (
                <button key={r.id} style={{ width: '100%', justifyContent: 'space-between' }} onClick={() => choose(r)}>
                  <span>{stockName(r)} <span className="muted">· {r.status === 'loaded' ? `${r.code}, part-shot (${r.frame_count} frames)` : `${r.exposures ?? '?'} exp`}</span></span>
                  <ExpiryBadge state={r.expiry_state} date={r.expires_on} />
                </button>
              ))}
            </div>
          )}
        </Loading>
      ) : (
        <div className="stack">
          <div><strong>{stockName(pick)}</strong> <span className="muted">· box ISO {pick.box_iso}</span></div>
          {pick.expired && (
            <div className="notice">
              This roll expired {pick.expired.years_past} year{pick.expired.years_past === 1 ? '' : 's'} ago ({pick.expires_on}).
              A common rule of thumb is to overexpose about 1 stop per decade past expiry, so about {pick.expired.stops.toFixed(1)} stop{pick.expired.stops > 1 ? 's' : ''} here.
              It depends a lot on how the film was stored, so treat it as a starting point.
            </div>
          )}
          <label>Shoot at ISO
            <input type="number" inputMode="numeric" value={iso} onChange={(e) => setIso(e.target.value)} />
          </label>
          <ErrorBox error={error} />
          <div className="row">
            <button onClick={() => setPick(null)}>Back</button>
            <button className="primary grow" onClick={load}>Load roll</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
