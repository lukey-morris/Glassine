import { useEffect, useRef, useState } from 'react';
import { get } from '../api.js';
import { describeList, scrollBack, toQuery } from '../router.js';
import { useLoad, Loading, StatusBadge, ExpiryBadge, PageHead, Empty } from '../ui.jsx';
import { pic } from '../pictures.js';
import { ScanLabelButton } from '../QrScanner.jsx';
import { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import Canister from '../canister.jsx';
import RollBoard from '../RollBoard.jsx';
import { NextStep } from '../next.jsx';
import { STATUSES, STATUS_LABEL, TYPE_LABEL, formatLabel, stockName, money, day } from '../format.js';

export default function Rolls({ query }) {
  // Everything but status is filtered on the server, so each status can show its count.
  const qs = new URLSearchParams(['stock', 'camera', 'year', 'type'].filter((k) => query[k]).map((k) => [k, query[k]])).toString();
  const rolls = useLoad(() => get('/api/rolls' + (qs ? '?' + qs : '')), [qs]);
  const stocks = useLoad(() => get('/api/stocks'));
  const cameras = useLoad(() => get('/api/cameras'));
  const years = useLoad(() => get('/api/rolls/years'));
  const setQ = (o) => {
    const next = new URLSearchParams(Object.entries({ ...query, ...o }).filter(([, x]) => x));
    location.hash = '/rolls' + (next.toString() ? '?' + next : '');
  };
  const sort = Object.hasOwn(SORT, query.sort) ? query.sort : '', desc = query.dir === 'desc';
  // Up, down, then back to the usual order.
  const sortBy = (k) => setQ(sort !== k ? { sort: k, dir: '' } : desc ? { sort: '', dir: '' } : { sort: k, dir: 'desc' });
  const th = (k, label, cls) => (
    <th className={cls} aria-sort={sort === k ? (desc ? 'descending' : 'ascending') : undefined}>
      <button className="th-sort" onClick={() => sortBy(k)}>{label}<Icon name="down" size={16} /></button>
    </th>
  );
  const sel = (k, label, opts) => (
    <select className={`pill-select ${query[k] ? 'set' : ''}`} aria-label={label} value={query[k] || ''} onChange={(e) => setQ({ [k]: e.target.value })}>
      <option value="">{label}</option>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const status = STATUSES.includes(query.status) ? query.status : '';
  const is = (s) => (r) => (s ? r.status === s : r.status !== 'in_stock');
  const count = (s) => rolls.data?.filter(is(s)).length ?? 0;
  const chips = ['', ...STATUSES.slice(1), 'in_stock'].filter((s) => s === '' || s === status || count(s));
  const named = (all, id, name) => { const x = all.data?.find((o) => String(o.id) === id); return x && name(x); };
  const label = [status && STATUS_LABEL[status], query.stock && named(stocks, query.stock, (s) => `${s.manufacturer} ${s.name}`), query.camera && named(cameras, query.camera, (c) => c.name), query.year, TYPE_LABEL[query.type]].filter(Boolean).join(', ');
  useEffect(() => { describeList(label); }, [label]);
  const [view, setView] = useState(() => localStorage.getItem('rollsView') || 'list');
  const show = (v) => { setView(v); localStorage.setItem('rollsView', v); };
  const table = view === 'table';
  // Back from a roll: to where the list was, once it's there again.
  const scroll = useRef(null);
  scroll.current ??= scrollBack(query);
  useEffect(() => { if (rolls.data && scroll.current) { window.scrollTo(0, scroll.current); scroll.current = 0; } }, [rolls.data]);
  return (
    <div className="page">
      <PageHead title="Rolls" sub={rolls.data ? `${count('')} shot, ${count('in_stock')} in stock` : ' '}>
        <div className="seg" role="group" aria-label="View">
          {[['list', 'List'], ['table', 'Light table']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} aria-pressed={view === k} onClick={() => show(k)}>{l}</button>)}
        </div>
        {rolls.data?.some(is(status)) && <a className="btn" href={`/api/export/shots.csv?${toQuery({ ...query, status, sort: '', dir: '' })}`} download title="Every frame of the rolls below, as a spreadsheet">Export CSV</a>}
        <ScanLabelButton /><a className="btn" href="#/labels">Print sleeve labels</a>
      </PageHead>
      <div className="row spread">
        <div className="chips" role="group" aria-label="Status">
          {!table && chips.map((s) => <button key={s} className={s === status ? 'on' : ''} aria-pressed={s === status} onClick={() => setQ({ status: s })}>{s ? STATUS_LABEL[s] : 'Shot'} <span>{count(s)}</span></button>)}
        </div>
        <div className="row" style={{ gap: 8 }}>
          {sel('stock', 'Film', (stocks.data || []).filter((s) => s.rolls || String(s.id) === query.stock).map((s) => [s.id, `${s.manufacturer} ${s.name}`]))}
          {sel('camera', 'Camera', (cameras.data || []).map((c) => [c.id, c.name]))}
          {sel('year', 'Year', (years.data || []).map((y) => [y, y]))}
          {sel('type', 'Type', Object.entries(TYPE_LABEL))}
        </div>
      </div>
      <Loading state={rolls}>
        {(all) => {
          if (table && all.some(is(''))) return <RollBoard rolls={all} onAll={(s) => { show('list'); setQ({ status: s }); }} />;
          const list = sorted(all.filter(is(status)), sort, desc);
          if (!list.length) {
            return <div className="card">{qs || status ? <Empty action={<button onClick={() => { location.hash = '/rolls'; }}>Clear filters</button>}>No rolls match these filters.</Empty>
              : <Empty action={<a className="btn primary" href="#/">Load a roll</a>}>Rolls show up here once you load them into a camera.</Empty>}</div>;
          }
          return (
            <section className="card table-wrap">
              <table>
                <thead><tr>{th('film', 'Film')}{th('camera', 'Camera', 'least')}{th('status', 'Status')}{th('frames', 'Frames', 'least')}{th('loaded', 'Loaded', 'less')}{th('cost', 'Per frame', 'less')}{th('next', 'Next step', 'end')}</tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className="click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                      <td><div className="film-cell"><Canister film={r} format={r.format} />
                        <div><a href={`#/rolls/${r.id}`} onClick={(e) => e.stopPropagation()} style={{ textDecoration: 'none' }}><strong>{stockName(r)}</strong></a>
                          <span className="muted small">{[r.code, formatLabel(r.format)].filter(Boolean).join(', ')}</span></div>
                        {r.cover_scan_id && <img className="cover" loading="lazy" src={pic(r.cover_scan_id)} alt="" />}
                      </div></td>
                      <td className="least">{r.camera_names || r.camera_name}</td>
                      <td><StatusBadge status={r.status} />{['expired', 'expiring'].includes(r.expiry_state) && <div style={{ marginTop: 4 }}><ExpiryBadge state={r.expiry_state} date={r.expires_on} /></div>}</td>
                      <td className="num nowrap least">{frames(r)}{r.status === 'loaded' && r.log_mode !== 'roll_only' && r.exposures > 0 && <span className="mini" aria-hidden="true"><u style={{ left: `${Math.min(1, r.frame_count / r.exposures) * 100}%` }} /></span>}</td>
                      <td className="nowrap less" style={{ color: 'var(--mid)' }}>{r.status !== 'in_stock' && <RollDate roll={r} k="loaded_on">{day(r.loaded_on) || 'Add date'}</RollDate>}</td>
                      <td className="num less">{money(r.cost_per_frame_cents)}</td>
                      <td className="end"><NextStep roll={r} reload={rolls.reload} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        }}
      </Loading>
    </div>
  );
}

// What each heading sorts by. Status and next step follow a roll's life, not the alphabet.
const step = (r) => STATUSES.indexOf(r.status);
const SORT = {
  film: stockName, camera: (r) => r.camera_names || r.camera_name, status: step, frames: (r) => r.frame_count || r.scan_count || null,
  loaded: (r) => r.loaded_on, cost: (r) => r.cost_per_frame_cents, next: (r) => step(r) + (r.status === 'loaded' && !r.camera_id ? 0.5 : 0),
};
/** Rolls with nothing to sort by stay at the end, either way up. Equal ones keep the usual order. */
function sorted(list, by, desc) {
  const value = SORT[by];
  if (!value) return list;
  return [...list].sort((a, b) => {
    const x = value(a) ?? null, y = value(b) ?? null;
    if (x === null || y === null) return (x === null) - (y === null);
    return (typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) : x - y) * (desc ? -1 : 1);
  });
}

const frames = (r) => {
  if (r.log_mode === 'roll_only' && !r.frame_count) return r.scan_count ? `${r.scan_count} scans` : '';
  if (r.status === 'loaded') return `${r.frame_count} of ${r.exposures ?? '?'}`;
  return r.frame_count || (r.scan_count ? `${r.scan_count} scans` : '');
};
