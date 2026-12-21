import { get } from '../api.js';
import { useLoad, Loading, StatusBadge, ExpiryBadge } from '../ui.jsx';
import { ScanLabelButton } from '../QrScanner.jsx';
import { STATUSES, STATUS_LABEL, TYPE_LABEL, FORMAT_LABEL, stockName, money } from '../format.js';

export default function Rolls({ query }) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString();
  const rolls = useLoad(() => get('/api/rolls' + (qs ? '?' + qs : '')), [qs]);
  const stocks = useLoad(() => get('/api/stocks'));
  const cameras = useLoad(() => get('/api/cameras'));
  const years = useLoad(() => get('/api/rolls/years'));
  const setQ = (k, v) => {
    const next = new URLSearchParams(Object.entries({ ...query, [k]: v }).filter(([, x]) => x));
    location.hash = '/rolls' + (next.toString() ? '?' + next : '');
  };
  const sel = (k, label, opts) => (
    <label>{label}
      <select value={query[k] || ''} onChange={(e) => setQ(k, e.target.value)}>
        <option value="">All</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <div className="stack">
      <div className="row spread"><h1>Rolls</h1>
        <div className="row"><ScanLabelButton /><a className="btn" href="#/labels">Print sleeve labels…</a></div>
      </div>
      <div className="form-grid card">
        {sel('status', 'Status', STATUSES.map((s) => [s, STATUS_LABEL[s]]))}
        {sel('stock', 'Film', (stocks.data || []).filter((s) => s.rolls || String(s.id) === query.stock).map((s) => [s.id, `${s.manufacturer} ${s.name}`]))}
        {sel('camera', 'Camera', (cameras.data || []).map((c) => [c.id, c.name]))}
        {sel('year', 'Year', (years.data || []).map((y) => [y, y]))}
        {sel('type', 'Type', Object.entries(TYPE_LABEL))}
      </div>
      <Loading state={rolls}>
        {(list) => list.length === 0 ? <p className="muted">No rolls match.</p> : (
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Roll</th><th>Film</th><th>Camera</th><th>Status</th><th>Frames</th><th>Loaded</th><th>Cost/frame</th></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                    <td className="mono">{r.code || <span className="muted">—</span>}</td>
                    <td>{stockName(r)} <span className="muted small">{FORMAT_LABEL[r.format]}</span></td>
                    <td>{r.camera_names || r.camera_name}</td>
                    <td><StatusBadge status={r.status} /> {r.expiry_state && r.expiry_state !== 'ok' && <ExpiryBadge state={r.expiry_state} date={r.expires_on} />}</td>
                    <td>{r.log_mode === 'roll_only' ? '' : r.frame_count || ''}{r.scan_count ? <span className="muted small"> · {r.scan_count} scans</span> : ''}</td>
                    <td className="small">{r.loaded_on?.slice(0, 10)}</td>
                    <td className="small">{money(r.cost_per_frame_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loading>
    </div>
  );
}
