import { useState } from 'react';
import { get } from '../api.js';
import { useLoad, Loading, ExpiryBadge } from '../ui.jsx';
import PurchaseDialog from '../PurchaseDialog.jsx';
import { Reminders } from '../reminders.jsx';
import { money, FORMAT_LABEL, TYPE_LABEL } from '../format.js';

export default function Inventory() {
  const state = useLoad(() => get('/api/inventory'));
  const [buying, setBuying] = useState(null); // null, 'form' or 'scan'
  return (
    <div className="stack">
      <div className="row spread">
        <h1>Inventory</h1>
        <div className="row">
          <button onClick={() => setBuying('scan')}>Scan a box</button>
          <button className="primary" onClick={() => setBuying('form')}>+ Add purchase</button>
        </div>
      </div>
      <Reminders />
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
      {buying && <PurchaseDialog scan={buying === 'scan'} onClose={() => setBuying(null)} onAdded={state.reload} />}
    </div>
  );
}
