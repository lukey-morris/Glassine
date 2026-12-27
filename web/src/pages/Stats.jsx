import { useState } from 'react';
import { get } from '../api.js';
import { useLoad, Loading, PageHead, Empty } from '../ui.jsx';
import { money, isoLabel, plural, MONTHS } from '../format.js';
import { Stars } from '../rating.jsx';
import { FilmName } from '../canister.jsx';

const TABS = { overview: 'Overview', compare: 'Compare film' };

export default function Stats({ query }) {
  const tab = query.tab === 'compare' ? 'compare' : 'overview';
  return (
    <div className="page">
      <PageHead title="Stats">
        <div className="tabs" role="group" aria-label="Stats">
          {Object.entries(TABS).map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} aria-pressed={tab === k} onClick={() => { location.hash = `/stats?tab=${k}`; }}>{l}</button>)}
        </div>
      </PageHead>
      {tab === 'overview' ? <Overview query={query} /> : <Compare query={query} />}
    </div>
  );
}

const showYear = (y) => { location.hash = `/stats?tab=overview&year=${y}`; };

/** One year at a time, the newest first. "All" shows every year side by side. */
function Overview({ query }) {
  const year = query.year || 'latest';
  const state = useLoad(() => get('/api/stats' + (year === 'all' ? '' : `?year=${year}`)), [year]);
  return (
    <Loading state={state}>
      {(s) => {
        if (!s.years.length) return <div className="card"><Empty icon="chart" action={<a className="btn primary" href="#/">Load a roll</a>}>Stats appear once you've loaded a roll.</Empty></div>;
        const years = [...s.years].reverse().filter((y) => y.rolls);
        const chosen = s.year ?? 'all';
        const opts = [...years.slice(0, 3).map((y) => y.year), ...(years.length > 1 ? ['all'] : [])];
        const unit = s.totals.frames ? 'frame' : 'roll'; // someone who never logs frames still gets a chart
        const n = s.totals[`${unit}s`];
        return (
          <>
            <div className="row">
              <div className="seg" role="group" aria-label="Year">
                {opts.map((y) => <button key={y} className={chosen === y ? 'on' : ''} aria-pressed={chosen === y} onClick={() => showYear(y)}>{y === 'all' ? 'All years' : y}</button>)}
              </div>
              {years.length > 3 && (
                <select className={`pill-select ${opts.includes(chosen) ? '' : 'set'}`} aria-label="Earlier year" value={opts.includes(chosen) ? '' : chosen} onChange={(e) => showYear(e.target.value)}>
                  <option value="" disabled>Earlier</option>
                  {years.slice(3).map((y) => <option key={y.year} value={y.year}>{y.year}</option>)}
                </select>
              )}
            </div>
            <section className="card hero">
              <div>
                <div className="hero-n">{n.toLocaleString()}</div>
                <div style={{ fontSize: 17, marginTop: 8 }}>{unit}{n === 1 ? '' : 's'} shot{s.year ? ` in ${s.year}` : ''}</div>
                <dl>
                  {unit === 'frame' && <div><dt>Rolls</dt><dd>{s.totals.rolls.toLocaleString()}</dd></div>}
                  <div><dt>Film and development</dt><dd>{s.totals.cost_cents ? money(s.totals.cost_cents) : '–'}</dd></div>
                  <div><dt>Cost per frame, finished rolls</dt><dd>{s.totals.cost_per_frame_cents != null ? money(s.totals.cost_per_frame_cents) : '–'}</dd></div>
                </dl>
              </div>
              <div>
                {s.months
                  ? <Stems title={`${unit === 'frame' ? 'Frames' : 'Rolls'} by month loaded`} points={s.months.map((m) => ({ key: m.month, label: MONTHS[m.month - 1], full: `${MONTHS[m.month - 1]} ${s.year}`, value: m[`${unit}s`], ...m }))} />
                  : <Stems title={`${unit === 'frame' ? 'Frames' : 'Rolls'} by year`} onPick={(y) => showYear(y.year)} points={s.years.map((y) => ({ key: y.year, label: y.year, full: y.year, value: y[`${unit}s`], ...y }))} />}
              </div>
            </section>
            <div className="cards">
              <Meters title="Film" unit="roll" rows={s.films} film />
              <Meters title="Cameras" unit="roll" rows={s.cameras} />
              <Meters title="Lenses" unit="frame" rows={s.lenses} />
            </div>
            <p className="muted small" style={{ margin: 0 }}>Cost per frame covers finished rolls with a price. Add prices when you buy film and when it comes back from the lab.</p>
          </>
        );
      }}
    </Loading>
  );
}

/** A dot on a stem for each month or year. The table underneath has every number. */
function Stems({ title, points, onPick }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const costs = points.some((p) => p.cost_cents);
  const tip = (p) => `${p.full}: ${plural(p.rolls, 'roll')}, ${plural(p.frames, 'frame')}`;
  return (
    <>
      <h2 style={{ fontSize: 15 }}>{title}</h2>
      <div className="stems">
        {points.map((p) => {
          const body = <>{p.value ? <><b>{p.value}</b><span className="rod" style={{ height: `${(p.value / max) * 150}px` }} /></> : <span className="none" />}<small>{p.label}</small></>;
          return onPick ? <button key={p.key} type="button" className="stem" title={tip(p)} aria-label={tip(p)} onClick={() => onPick(p)}>{body}</button> : <div key={p.key} className="stem" title={tip(p)}>{body}</div>;
        })}
      </div>
      <details className="small" style={{ marginTop: 16 }}>
        <summary className="muted">Show as a table</summary>
        <table>
          <thead><tr><th>{onPick ? 'Year' : 'Month'}</th><th>Rolls</th><th>Frames</th>{costs && <><th>Cost</th><th>Per frame</th></>}</tr></thead>
          <tbody>{points.map((p) => <tr key={p.key}><td>{p.full}</td><td>{p.rolls}</td><td>{p.frames}</td>{costs && <><td>{p.cost_cents ? money(p.cost_cents) : ''}</td><td>{money(p.cost_per_frame_cents)}</td></>}</tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

function Meters({ title, unit, rows, film }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="card">
      <div className="row spread"><h2 style={{ margin: 0 }}>{title}</h2><span className="muted small">{unit}s</span></div>
      {rows.length === 0 && <p className="muted small">Nothing yet.</p>}
      {rows.map((r) => (
        <div key={r.id} className="meter" title={`${r.name}: ${plural(r.count, unit)}`}>
          <div>{film ? <FilmName film={r.name} size={34}>{r.name}</FilmName> : <span>{r.name}</span>}<b className="num">{r.count.toLocaleString()}</b></div>
          <span className="track"><i style={{ width: `${(r.count / max) * 100}%` }} /></span>
        </div>
      ))}
    </section>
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
      {(d) => d.stocks.length === 0 ? <div className="card"><Empty>Add scans to at least one roll to compare how a film looks.</Empty></div> : (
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
                <div className="muted small">{g.rolls} roll{g.rolls === 1 ? '' : 's'} · {g.frames} frames{g.picks ? ` · ${g.picks} pick${g.picks === 1 ? '' : 's'}` : ''}{g.avg_rating != null ? ` · ${g.avg_rating.toFixed(1)} stars on average` : ''}</div>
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
