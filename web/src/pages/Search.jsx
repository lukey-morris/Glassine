import { useEffect, useState } from 'react';
import { get } from '../api.js';
import { StatusBadge, ErrorBox } from '../ui.jsx';
import { stockName, filedAt } from '../format.js';
import { ScanLabelButton } from '../QrScanner.jsx';

export default function Search({ q = '' }) {
  const [text, setText] = useState(q);
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    get('/api/search?q=' + encodeURIComponent(q), { cache: false }).then(setRes, setError);
  }, [q]);
  useEffect(() => {
    const t = setTimeout(() => { if (text !== q) location.replace('#/search' + (text ? '?q=' + encodeURIComponent(text) : '')); }, 300);
    return () => clearTimeout(t);
  }, [text, q]);
  return (
    <div className="stack">
      <div className="row spread"><h1>Search</h1><ScanLabelButton /></div>
      <input autoFocus type="search" placeholder="Roll code, notes, binder, frame notes, dev notes, lab, film…" value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorBox error={error} />
      {res && (
        <>
          <div className="card">
            <h2>Rolls <span className="muted small">{res.rolls.length}</span></h2>
            {res.rolls.map((r) => (
              <div key={r.id} style={{ padding: '.4rem 0', borderBottom: '1px solid var(--line)' }}>
                <a href={`#/rolls/${r.id}`}><span className="mono">{r.code || 'unloaded'}</span> · {stockName(r)}</a> <StatusBadge status={r.status} />
                {filedAt(r) && <span className="small"> 🗂 {filedAt(r)}</span>}
                {[r.notes, r.dev_notes].filter(Boolean).map((n, i) => <div key={i} className="muted small">{n}</div>)}
              </div>
            ))}
          </div>
          <div className="card">
            <h2>Frames <span className="muted small">{res.frames.length}</span></h2>
            {res.frames.map((f) => (
              <div key={f.id} className="row" style={{ padding: '.4rem 0', borderBottom: '1px solid var(--line)', flexWrap: 'nowrap' }}>
                {f.scan_id && <img className="thumb-sm" loading="lazy" src={`/api/files/${f.scan_id}/preview`} alt="" />}
                <div>
                  <a href={`#/rolls/${f.roll_id}?tab=sheet`}><span className="mono">{f.roll_code}</span> #{f.number}</a> <span className="muted small">{f.stock}</span>
                  {filedAt(f) && <div className="small">🗂 {filedAt(f)}, frame {f.number}</div>}
                  <div className="small">{f.notes}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
