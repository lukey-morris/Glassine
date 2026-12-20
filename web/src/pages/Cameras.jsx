import { useState } from 'react';
import { get, post, enqueue } from '../api.js';
import { useLoad, Loading, Modal, ErrorBox, ExpiryBadge } from '../ui.jsx';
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
  const [loading, setLoading] = useState(null);
  const [finishing, setFinishing] = useState(null);

  return (
    <div className="stack">
      <div className="row spread"><h1>What's loaded</h1></div>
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
                      <div style={{ marginTop: '.4rem' }}>
                        <strong>{c.roll.frame_count}</strong><span className="muted"> / {c.roll.exposures ?? '?'} frames logged</span>
                      </div>
                    </div>
                    <div className="row">
                      <button className="primary grow" onClick={() => go(`/log/${c.roll.id}`)}>Log frame</button>
                      <button onClick={() => setFinishing(c)}>Finish roll</button>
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
      {loading && <LoadRollDialog camera={loading} onClose={() => setLoading(null)} onDone={() => { setLoading(null); state.reload(); }} />}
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

export function LoadRollDialog({ camera, onClose, onDone }) {
  const rolls = useLoad(() => get(`/api/cameras/${camera.id}/loadable`), [camera.id]);
  const [pick, setPick] = useState(null);
  const [iso, setIso] = useState('');
  const [error, setError] = useState(null);

  const choose = (r) => { setPick(r); setIso(String(r.expired?.suggested_iso ?? r.box_iso)); };

  const load = async () => {
    setError(null);
    try {
      const r = await post(`/api/rolls/${pick.id}/load`, { camera_id: camera.id, shot_iso: Number(iso) || pick.box_iso });
      onDone(r);
    } catch (e) { setError(e); }
  };

  return (
    <Modal title={`Load ${camera.name}`} onClose={onClose}>
      {!pick ? (
        <Loading state={rolls}>
          {(list) => list.length === 0 ? <p className="muted">No {FORMAT_LABEL[camera.format]} rolls in stock.</p> : (
            <div className="stack">
              <p className="muted small" style={{ margin: 0 }}>Oldest expiry first.</p>
              {list.map((r) => (
                <button key={r.id} style={{ width: '100%', justifyContent: 'space-between' }} onClick={() => choose(r)}>
                  <span>{stockName(r)} <span className="muted">· {r.exposures ?? '?'} exp</span></span>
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
