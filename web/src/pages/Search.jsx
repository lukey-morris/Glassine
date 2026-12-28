import { useEffect, useState } from 'react';
import { get } from '../api.js';
import { StatusBadge, ErrorBox, PageHead, Empty } from '../ui.jsx';
import { pic } from '../pictures.js';
import Canister, { FilmName } from '../canister.jsx';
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
    <div className="page">
      <PageHead title="Search"><ScanLabelButton /></PageHead>
      <input autoFocus type="search" aria-label="Search" placeholder="Roll code, film, lab, binder or anything in your notes" className="search-box" value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorBox error={error} />
      {res && !res.rolls.length && !res.frames.length && <div className="card"><Empty icon="search">Nothing matches “{q}”.</Empty></div>}
      {res?.rolls.length > 0 && (
        <section className="card">
          <h2>Rolls <span className="muted small">{res.rolls.length}</span></h2>
          {res.rolls.map((r) => (
            <div key={r.id} className="hit row spread">
              <FilmName film={r} format={r.format} size={52}>
                <a href={`#/rolls/${r.id}`}><strong>{stockName(r)}</strong></a>
                <div className="muted small"><span className="mono">{r.code || 'Not loaded yet'}</span>{filedAt(r) && ` · ${filedAt(r)}`}</div>
                {[r.notes, r.dev_notes].filter(Boolean).map((n, i) => <div key={i} className="small">{n}</div>)}
              </FilmName>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </section>
      )}
      {res?.frames.length > 0 && (
        <section className="card">
          <h2>Frames <span className="muted small">{res.frames.length}</span></h2>
          {res.frames.map((f) => (
            <div key={f.id} className="hit row" style={{ flexWrap: 'nowrap', gap: 16 }}>
              {f.scan_id ? <img className="thumb-sm" loading="lazy" src={pic(f.scan_id)} alt="" /> : <span className="cover none" />}
              <Canister film={f.stock} />
              <div>
                <a href={`#/rolls/${f.roll_id}?tab=${f.scan_id ? 'sheet' : 'frames'}`}><strong>{f.stock}</strong>, frame {f.number}</a>
                <div className="muted small"><span className="mono">{f.roll_code}</span>{filedAt(f) && ` · ${filedAt(f)}, frame ${f.number}`}</div>
                <div className="small">{f.notes}</div>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
