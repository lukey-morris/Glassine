import { get } from '../api.js';
import { useLoad, Loading, StatusBadge, ExpiryBadge, PageHead, Empty } from '../ui.jsx';
import { ScanLabelButton } from '../QrScanner.jsx';
import { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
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
  return (
    <div className="page">
      <PageHead title="Rolls" sub={rolls.data ? `${count('')} shot, ${count('in_stock')} in stock` : ' '}>
        <ScanLabelButton /><a className="btn" href="#/labels"><Icon name="tag" size={18} />Print sleeve labels</a>
      </PageHead>
      <div className="row spread">
        <div className="chips" role="group" aria-label="Status">
          {chips.map((s) => <button key={s} className={s === status ? 'on' : ''} aria-pressed={s === status} onClick={() => setQ({ status: s })}>{s ? STATUS_LABEL[s] : 'Shot'} <span>{count(s)}</span></button>)}
        </div>
        <div className="row" style={{ gap: 0 }}>
          {sel('stock', 'Film', (stocks.data || []).filter((s) => s.rolls || String(s.id) === query.stock).map((s) => [s.id, `${s.manufacturer} ${s.name}`]))}
          {sel('camera', 'Camera', (cameras.data || []).map((c) => [c.id, c.name]))}
          {sel('year', 'Year', (years.data || []).map((y) => [y, y]))}
          {sel('type', 'Type', Object.entries(TYPE_LABEL))}
        </div>
      </div>
      <Loading state={rolls}>
        {(all) => {
          const list = all.filter(is(status));
          if (!list.length) {
            return <div className="card">{qs || status ? <Empty action={<button onClick={() => { location.hash = '/rolls'; }}>Clear filters</button>}>No rolls match these filters.</Empty>
              : <Empty action={<a className="btn primary" href="#/">Load a roll</a>}>Rolls show up here once you load them into a camera.</Empty>}</div>;
          }
          return (
            <section className="card table-wrap">
              <table>
                <thead><tr><th>Film</th><th className="least">Camera</th><th>Status</th><th className="least">Frames</th><th className="less">Loaded</th><th className="less">Per frame</th><th className="end">Next step</th></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className="click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                      <td><div className="film-cell">
                        {r.cover_scan_id ? <img className="cover" loading="lazy" src={`/api/files/${r.cover_scan_id}/preview`} alt="" /> : <span className="cover none"><Icon name="film" size={18} /></span>}
                        <div><a href={`#/rolls/${r.id}`} onClick={(e) => e.stopPropagation()} style={{ textDecoration: 'none' }}><strong>{stockName(r)}</strong></a>
                          <span className="muted small">{r.code && <><span className="mono">{r.code}</span> · </>}{formatLabel(r.format)}</span></div>
                      </div></td>
                      <td className="least">{r.camera_names || r.camera_name}</td>
                      <td><StatusBadge status={r.status} />{['expired', 'expiring'].includes(r.expiry_state) && <div style={{ marginTop: 4 }}><ExpiryBadge state={r.expiry_state} date={r.expires_on} /></div>}</td>
                      <td className="num nowrap least">{frames(r)}</td>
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

const frames = (r) => {
  if (r.log_mode === 'roll_only' && !r.frame_count) return r.scan_count ? `${r.scan_count} scans` : '';
  if (r.status === 'loaded') return `${r.frame_count} of ${r.exposures ?? '?'}`;
  return r.frame_count || (r.scan_count ? `${r.scan_count} scans` : '');
};
