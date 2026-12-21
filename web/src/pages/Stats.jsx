import { useState } from 'react';
import { get } from '../api.js';
import { useLoad, Loading } from '../ui.jsx';
import { money, isoLabel } from '../format.js';
import { Stars } from '../rating.jsx';

const TABS = { overview: 'Overview', compare: 'Compare film' };

export default function Stats({ query }) {
  const tab = query.tab === 'compare' ? 'compare' : 'overview';
  return (
    <div>
      <h1>Stats</h1>
      <div className="tabs">
        {Object.entries(TABS).map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => { location.hash = `/stats?tab=${k}`; }}>{l}</button>)}
      </div>
      {tab === 'overview' ? <Overview query={query} /> : <Compare query={query} />}
    </div>
  );
}

const Tile = ({ label, value }) => <div className="card tile"><div className="muted small">{label}</div><div className="tile-value">{value}</div></div>;

function Overview({ query }) {
  const state = useLoad(() => get('/api/stats' + (query.year ? `?year=${query.year}` : '')), [query.year]);
  return (
    <Loading state={state}>
      {(s) => s.years.length === 0 ? <p className="muted">Stats appear once you've loaded a roll.</p> : (
        <div className="stack">
          <label style={{ maxWidth: 180 }}>Year
            <select value={query.year || ''} onChange={(e) => { location.hash = `/stats?tab=overview${e.target.value ? `&year=${e.target.value}` : ''}`; }}>
              <option value="">All years</option>
              {[...s.years].reverse().map((y) => <option key={y.year} value={y.year}>{y.year}</option>)}
            </select>
          </label>
          <div className="tiles">
            <Tile label="Rolls shot" value={s.totals.rolls.toLocaleString()} />
            <Tile label="Frames" value={s.totals.frames.toLocaleString()} />
            <Tile label="Film and development" value={s.totals.cost_cents ? money(s.totals.cost_cents) : '—'} />
            <Tile label="Cost per frame" value={s.totals.cost_per_frame_cents != null ? money(s.totals.cost_per_frame_cents) : '—'} />
          </div>
          {s.years.length > 1 && <Years years={s.years} selected={query.year} />}
          <div className="cards">
            <Bars title="Most-used film" unit="roll" rows={s.films} />
            <Bars title="Most-used cameras" unit="roll" rows={s.cameras} />
            <Bars title="Most-used lenses" unit="frame" rows={s.lenses} />
          </div>
          <p className="muted small">Cost per frame covers finished rolls with a price. Add prices when you buy film and when it comes back from the lab.</p>
        </div>
      )}
    </Loading>
  );
}

/** Columns: rolls per year. Hover for the rest; the table has every number. */
function Years({ years, selected }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(...years.map((y) => y.rolls));
  const h = hover ?? null;
  return (
    <div className="card stack">
      <h2>Rolls per year</h2>
      <div className="years" onMouseLeave={() => setHover(null)}>
        {years.map((y) => (
          <button key={y.year} type="button" className={`year ${selected && selected !== y.year ? 'dim' : ''}`} onMouseEnter={() => setHover(y)} onFocus={() => setHover(y)} onBlur={() => setHover(null)}
            onClick={() => { location.hash = `/stats?tab=overview${selected === y.year ? '' : `&year=${y.year}`}`; }}
            aria-label={`${y.year}: ${y.rolls} rolls`}>
            <span className="year-n">{y.rolls || ''}</span>
            <span className="year-bar" style={{ height: `${(y.rolls / max) * 120}px` }} />
            <span className="year-l">{y.year}</span>
            {h === y && (
              <span className="tip">{y.year}: {y.rolls} roll{y.rolls === 1 ? '' : 's'}, {y.frames} frames{y.cost_cents ? `, ${money(y.cost_cents)}` : ''}{y.cost_per_frame_cents != null ? ` (${money(y.cost_per_frame_cents)}/frame)` : ''}</span>
            )}
          </button>
        ))}
      </div>
      <details className="small">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>Year</th><th>Rolls</th><th>Frames</th><th>Cost</th><th>Per frame</th></tr></thead>
          <tbody>{[...years].reverse().map((y) => <tr key={y.year}><td>{y.year}</td><td>{y.rolls}</td><td>{y.frames}</td><td>{y.cost_cents ? money(y.cost_cents) : ''}</td><td>{money(y.cost_per_frame_cents)}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

function Bars({ title, unit, rows }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="card">
      <h2>{title}</h2>
      <div className="muted small" style={{ marginBottom: '.5rem' }}>By {unit}s</div>
      {rows.length === 0 && <p className="muted small">Nothing yet.</p>}
      {rows.map((r) => (
        <div key={r.id} className="bar-row" title={`${r.name}: ${r.count} ${unit}${r.count === 1 ? '' : 's'}`}>
          <div className="small">{r.name}</div>
          <div className="bar-line"><span className="bar" style={{ width: `calc((100% - 3.5rem) * ${r.count / max})` }} /><span className="small">{r.count.toLocaleString()}</span></div>
        </div>
      ))}
    </div>
  );
}

const BY = { camera: 'Camera', iso: 'ISO', lab: 'Lab' };

function Compare({ query }) {
  const by = BY[query.by] ? query.by : 'camera';
  const state = useLoad(() => get(`/api/compare?by=${by}${query.stock ? `&stock_id=${query.stock}` : ''}`), [by, query.stock]);
  const [open, setOpen] = useState(null);
  const set = (o) => { const q = { by, stock: query.stock, ...o }; location.hash = `/stats?tab=compare&by=${q.by}${q.stock ? `&stock=${q.stock}` : ''}`; };
  return (
    <Loading state={state}>
      {(d) => d.stocks.length === 0 ? <p className="muted">Add scans to at least one roll to compare how a film looks.</p> : (
        <div className="stack">
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label style={{ minWidth: 240 }}>Film
              <select value={d.stock_id ?? ''} onChange={(e) => set({ stock: e.target.value })}>
                {d.stocks.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.rolls} roll{s.rolls === 1 ? '' : 's'})</option>)}
              </select>
            </label>
            <div className="seg" role="radiogroup" aria-label="Compare by">
              {Object.entries(BY).map(([k, l]) => <button key={k} role="radio" aria-checked={by === k} className={by === k ? 'on' : ''} onClick={() => set({ by: k })}>{l}</button>)}
            </div>
          </div>
          {d.groups.length === 1 && <p className="muted small">All of this film was shot with the same {BY[by] === 'ISO' ? 'ISO' : BY[by].toLowerCase()}, so there's only one column so far.</p>}
          <div className="compare">
            {d.groups.map((g) => (
              <section key={g.key} className="card">
                <h2>{g.label}</h2>
                <div className="muted small">{g.rolls} roll{g.rolls === 1 ? '' : 's'} · {g.frames} frames{g.picks ? ` · ${g.picks} pick${g.picks === 1 ? '' : 's'}` : ''}{g.avg_rating != null ? ` · ${g.avg_rating.toFixed(1)}★ average` : ''}</div>
                <div className="compare-pics">
                  {g.scans.map((s) => (
                    <button key={s.scan_id} onClick={() => setOpen(s)} aria-label={`${s.roll_code} frame ${s.number}`}><img loading="lazy" src={`/api/files/${s.scan_id}/preview`} alt="" /></button>
                  ))}
                </div>
                {g.scans.length === 0 && <p className="muted small">No scans.</p>}
              </section>
            ))}
          </div>
          <p className="muted small">Picks and the highest-rated frames come first. Rejected frames are left out.</p>
          {open && (
            <div className="loupe" onClick={() => setOpen(null)}>
              <img src={`/api/files/${open.scan_id}/preview?size=large`} alt="" />
              <div className="loupe-cap">
                <a href={`#/rolls/${open.roll_id}`} className="mono">{open.roll_code}</a> #{open.number} · {[open.camera, isoLabel(open), open.aperture && `f/${open.aperture}`, open.shutter, open.lab].filter(Boolean).join(' · ')} <Stars value={open.rating} />
              </div>
            </div>
          )}
        </div>
      )}
    </Loading>
  );
}
