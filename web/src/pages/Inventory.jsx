import { useState } from 'react';
import { get, post } from '../api.js';
import { useLoad, Loading, Modal, ErrorBox, ExpiryBadge, Fields } from '../ui.jsx';
import { money, FORMATS, FORMAT_LABEL, TYPE_LABEL, todayLocal, toCents } from '../format.js';

export default function Inventory() {
  const state = useLoad(() => get('/api/inventory'));
  const [buying, setBuying] = useState(false);
  return (
    <div className="stack">
      <div className="row spread">
        <h1>Inventory</h1>
        <button className="primary" onClick={() => setBuying(true)}>+ Add purchase</button>
      </div>
      <Loading state={state}>
        {({ groups, rolls, totals }) => (
          <>
            <div className="card">
              <div className="row spread">
                <h2>Stock on hand</h2>
                <span className="muted small">{totals.rolls} roll{totals.rolls === 1 ? '' : 's'}{totals.value_cents ? ` · ${money(totals.value_cents)}` : ''}</span>
              </div>
              {groups.length === 0 ? <p className="muted">Nothing in stock. Add a purchase to get started.</p> : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Film</th><th>Format</th><th>Type</th><th>Rolls</th><th>Soonest expiry</th></tr></thead>
                    <tbody>
                      {groups.map((g) => (
                        <tr key={`${g.stock_id}-${g.format}`}>
                          <td>{g.manufacturer} {g.name} <span className="muted small">ISO {g.box_iso}</span></td>
                          <td>{FORMAT_LABEL[g.format] || g.format}</td>
                          <td>{TYPE_LABEL[g.type]}</td>
                          <td><strong>{g.count}</strong></td>
                          <td><ExpiryBadge state={g.expiry_state} date={g.soonest_expiry} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {rolls.length > 0 && (
              <div className="card">
                <h2>In-stock rolls by expiry</h2>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Film</th><th>Format</th><th>Expiry</th><th>Storage</th><th>Bought</th><th>Price</th></tr></thead>
                    <tbody>
                      {rolls.map((r) => (
                        <tr key={r.id} className="click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                          <td>{r.stock_manufacturer} {r.stock_name}</td>
                          <td>{FORMAT_LABEL[r.format] || r.format}{r.exposures ? ` · ${r.exposures}` : ''}</td>
                          <td><ExpiryBadge state={r.expiry_state} date={r.expires_on} /></td>
                          <td>{r.storage}</td>
                          <td className="small">{r.purchased_on}{r.supplier ? ` · ${r.supplier}` : ''}</td>
                          <td>{money(r.price_cents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </Loading>
      {buying && <PurchaseDialog onClose={() => setBuying(false)} onDone={() => { setBuying(false); state.reload(); }} />}
    </div>
  );
}

const DEFAULT_EXPOSURES = { '35mm': 36, '120': 10, sheet: 1, half_frame: 72 };

function PurchaseDialog({ onClose, onDone }) {
  const stocks = useLoad(() => get('/api/stocks'));
  const [v, setV] = useState({ format: '35mm', exposures: '36', qty: '1', purchased_on: todayLocal(), storage: 'fridge' });
  const [error, setError] = useState(null);
  const onChange = (nv) => {
    if (nv.format !== v.format) nv.exposures = String(DEFAULT_EXPOSURES[nv.format] ?? '');
    setV(nv);
  };
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await post('/api/rolls/purchase', {
        stock_id: Number(v.stock_id), format: v.format, exposures: v.exposures ? Number(v.exposures) : null,
        qty: Number(v.qty), purchased_on: v.purchased_on || null, supplier: v.supplier || null,
        unit_price_cents: toCents(v.unit_price), expires_on: v.expires_on || null, storage: v.storage || null, notes: v.notes || null,
      });
      onDone();
    } catch (err) { setError(err); }
  };
  return (
    <Modal title="Add purchase" onClose={onClose}>
      <Loading state={stocks}>
        {(list) => (
          <form onSubmit={submit} className="stack">
            <Fields value={v} onChange={onChange} fields={[
              { k: 'stock_id', label: 'Film stock', required: true, wide: true, options: list.map((s) => [s.id, `${s.manufacturer} ${s.name} (ISO ${s.box_iso})`]) },
              { k: 'format', label: 'Format', required: true, options: FORMATS.map((f) => [f, FORMAT_LABEL[f]]) },
              { k: 'exposures', label: 'Exposures', type: 'number' },
              { k: 'qty', label: 'Quantity', type: 'number', required: true },
              { k: 'unit_price', label: 'Price per roll', type: 'number', step: '0.01' },
              { k: 'purchased_on', label: 'Bought on', type: 'date' },
              { k: 'expires_on', label: 'Expires', type: 'date' },
              { k: 'supplier', label: 'Supplier' },
              { k: 'storage', label: 'Storage', options: ['fridge', 'freezer', 'shelf'] },
              { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
            ]} />
            <p className="muted small" style={{ margin: 0 }}>Missing a stock? Add it under <a href="#/gear?tab=stocks">Gear → Film stocks</a>.</p>
            <ErrorBox error={error} />
            <button className="primary big" type="submit">Add {v.qty || 1} roll{Number(v.qty) === 1 ? '' : 's'}</button>
          </form>
        )}
      </Loading>
    </Modal>
  );
}
