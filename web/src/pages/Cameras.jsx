import { useEffect, useState } from 'react';
import { get, post } from '../api.js';
import { useLoad, DateTime, Loading, Modal, ErrorBox, ExpiryBadge, PageHead, Empty, Ticks, Menu } from '../ui.jsx';
import GearPicker from '../picker.jsx';
import Icon from '../icons.jsx';
import PurchaseDialog from '../PurchaseDialog.jsx';
import { NeedsYou, finishRoll } from '../next.jsx';
import { clearToast } from '../toast.jsx';
import { stockName, isoLabel, formatLabel, plural, day, nowLocal } from '../format.js';
import { RollDate } from '../EditDate.jsx';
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
  const [buying, setBuying] = useState(false);
  const [bought, setBought] = useState(0);
  const loaded = (state.data || []).filter((c) => c.roll);
  const frames = loaded.reduce((n, c) => n + c.roll.frame_count, 0);

  return (
    <div className="page">
      <PageHead title="What's loaded" sub={loaded.length ? `${plural(frames, 'frame')} logged across ${plural(loaded.length, 'roll')}` : state.data ? 'No film in a camera right now' : ' '}>
        <button onClick={() => setBuying(true)}><Icon name="plus" size={18} />Add purchase</button>
      </PageHead>
      <Loading state={state}>
        {(cams) => (
          <div className="dash">
            <div className="dash-main">
              {cams.length === 0 ? (
                <div className="card"><Empty icon="camera" action={<a className="btn primary" href="#/gear?tab=cameras">Add a camera</a>}>Add your first camera to load film into it and log what you shoot.</Empty></div>
              ) : (
                <div className="cards">
                  {cams.map((c) => (c.roll
                    ? <LoadedCamera key={c.id} camera={c} onMove={() => setMoving(c.roll)} />
                    : <EmptyCamera key={c.id} camera={c} onLoad={() => setLoading(c)} />))}
                </div>
              )}
              {parked.data?.length > 0 && (
                <section className="card stack">
                  <h2>Part-shot, not in a camera</h2>
                  {parked.data.map((r) => (
                    <div key={r.id} className="row spread">
                      <span><a href={`#/rolls/${r.id}`}>{stockName(r)}</a> <span className="muted small"><span className="mono">{r.code}</span> · {r.frame_count} of {r.exposures ?? '?'} frames logged</span></span>
                      <button onClick={() => setMoving(r)}>Load again</button>
                    </div>
                  ))}
                </section>
              )}
            </div>
            <NeedsYou key={bought} onChange={reload} />
          </div>
        )}
      </Loading>
      {moving && <MoveRollDialog roll={moving} onClose={() => setMoving(null)} onDone={() => { clearToast(); setMoving(null); reload(); }} />}
      {loading && <LoadRollDialog camera={loading} onClose={() => setLoading(null)} onDone={() => { clearToast(); setLoading(null); reload(); }} />}
      {buying && <PurchaseDialog onClose={() => setBuying(false)} onAdded={() => { reload(); setBought((n) => n + 1); }} />}
    </div>
  );
}

const CamHead = ({ camera: c }) => (
  <header><div><h2>{c.name}</h2>{c.serial && <span className="mono muted small">{c.serial}</span>}</div><span className="badge code">{formatLabel(c.format)}</span></header>
);

function LoadedCamera({ camera: c, onMove }) {
  const r = c.roll;
  const whole = r.log_mode === 'roll_only';
  const left = r.exposures == null ? null : r.exposures - r.frame_count;
  return (
    <article className="card cam">
      <CamHead camera={c} />
      <div>
        <a className="film" href={`#/rolls/${r.id}`}>{stockName(r)}</a>
        <div className="muted small" style={{ marginTop: 4 }}><span className="mono">{r.code}</span> · {isoLabel(r)} · <RollDate roll={r} k="loaded_on">{c.days_loaded == null ? 'add date loaded' : c.days_loaded > 0 ? `${plural(c.days_loaded, 'day')} in` : 'loaded today'}</RollDate></div>
      </div>
      {whole ? <p className="muted small" style={{ margin: 0 }}>Whole roll only, frames aren't logged</p> : (
        <div>
          <Ticks done={r.frame_count} total={r.exposures} />
          <div className="row spread muted small" style={{ marginTop: 8 }}>
            <span><strong style={{ color: 'var(--text)' }}>{r.frame_count}</strong> of {r.exposures ?? '?'} logged</span>
            {left != null && <span>{left > 0 ? `${left} left` : left ? `${-left} extra` : 'Full'}</span>}
          </div>
        </div>
      )}
      <footer>
        {!whole && <button className="primary grow" onClick={() => go(`/log/${r.id}`)}>Log a frame</button>}
        <button className={whole ? 'primary grow' : ''} onClick={() => finishRoll(r)}>{whole ? 'Finish roll' : 'Finish'}</button>
        <Menu label={`More for ${r.code}`}>
          <button onClick={onMove}>Move or take out</button>
          <a className="btn" href={`#/rolls/${r.id}`}>Open the roll</a>
          <a className="btn" href={`#/labels?ids=${r.id}`}>Print a sleeve label</a>
        </Menu>
      </footer>
    </article>
  );
}

const EmptyCamera = ({ camera: c, onLoad }) => (
  <article className="card cam vacant">
    <CamHead camera={c} />
    <div>
      <div className="film muted">Empty</div>
      <div className="muted small" style={{ marginTop: 4 }}>{c.available_rolls ? `${plural(c.available_rolls, 'roll')} of ${formatLabel(c.format)} in stock` : `No ${formatLabel(c.format)} in stock`}</div>
    </div>
    <footer><button className="grow" disabled={!c.available_rolls} onClick={onLoad}><Icon name="plus" size={18} />Load a roll</button></footer>
  </article>
);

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
  const unload = async () => {
    setError(null);
    try { await post(`/api/rolls/${roll.id}/unload`, {}); onDone(); } catch (e) { setError(e); }
  };
  const fits = (cams.data || []).filter((c) => c.format === roll.format && c.id !== roll.camera_id);
  return (
    <Modal title={`${roll.camera_id ? 'Move' : 'Load'} ${roll.code}`} onClose={onClose}>
      <div className="stack">
        {cams.data && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); move({ camera_id: Number(cam), start_frame: Number(from) }); }}>
            <GearPicker label={`Camera (${formatLabel(roll.format)})`} kind="cameras" required list={fits} format={roll.format} fixedFormat
              disabled={(c) => c.roll && `has ${c.roll.code}`} value={cam} onChange={setCam} />
            <label>First frame in this camera<input type="number" min="1" required value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <p className="muted small" style={{ margin: 0 }}>Frames before this keep the camera they were shot with. If you wind past a few blank frames, count them too.</p>
            <button className="primary big" type="submit">{roll.camera_id ? 'Move roll' : 'Load roll'}</button>
          </form>
        )}
        <ErrorBox error={error} />
        {roll.camera_id && <button style={{ width: '100%' }} onClick={() => move({ camera_id: null })}>Just take it out for now</button>}
        {roll.camera_id && last === 0 && <button style={{ width: '100%' }} onClick={unload}>It's unused, put it back in stock</button>}
      </div>
    </Modal>
  );
}

export function LoadRollDialog({ camera, onClose, onDone }) {
  const rolls = useLoad(() => get(`/api/cameras/${camera.id}/loadable`), [camera.id]);
  const [pick, setPick] = useState(null);
  const [iso, setIso] = useState('');
  const [on, setOn] = useState(() => nowLocal().slice(0, 16));
  const [error, setError] = useState(null);

  const [moving, setMoving] = useState(null); // a part-shot roll goes back in without losing its frames
  const choose = (r) => { if (r.status === 'loaded') { setMoving(r); return; } setPick(r); setIso(String(r.expired?.suggested_iso ?? r.box_iso)); };

  const load = async () => {
    setError(null);
    try {
      const r = await post(`/api/rolls/${pick.id}/load`, { camera_id: camera.id, shot_iso: Number(iso) || pick.box_iso, date: on || undefined });
      onDone(r);
    } catch (e) { setError(e); }
  };

  if (moving) return <MoveRollDialog roll={moving} onClose={onClose} onDone={onDone} />;
  return (
    <Modal title={`Load ${camera.name}`} onClose={onClose}>
      {!pick ? (
        <Loading state={rolls}>
          {(list) => list.length === 0 ? <Empty icon="box">No {formatLabel(camera.format)} rolls in stock.</Empty> : (
            <div className="stack">
              <p className="muted small" style={{ margin: 0 }}>Oldest expiry first.</p>
              {list.map((r) => (
                <button key={r.id} style={{ width: '100%', justifyContent: 'space-between', borderRadius: 12, minHeight: 48 }} onClick={() => choose(r)}>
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
              This roll expired {pick.expired.years_past} year{pick.expired.years_past === 1 ? '' : 's'} ago ({day(pick.expires_on)}).
              A common rule of thumb is to overexpose about 1 stop per decade past expiry, so about {pick.expired.stops.toFixed(1)} stop{pick.expired.stops > 1 ? 's' : ''} here.
              It depends a lot on how the film was stored, so treat it as a starting point.
            </div>
          )}
          <label>Shoot at ISO
            <input type="number" inputMode="numeric" value={iso} onChange={(e) => setIso(e.target.value)} />
          </label>
          <DateTime label="Loaded on" value={on} onChange={setOn} />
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
