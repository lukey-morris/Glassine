import { Fragment, useState } from 'react';
import { get } from '../api.js';
import { useLoad, useWidth, Loading, ExpiryBadge, PageHead, Empty } from '../ui.jsx';
import PurchaseDialog from '../PurchaseDialog.jsx';
import { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import Canister from '../canister.jsx';
import { NextStep } from '../next.jsx';
import { money, stockName, formatLabel, TYPE_LABEL, month, day, plural } from '../format.js';

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const sum = (rolls) => rolls.reduce((n, r) => n + (r.price_cents ?? 0), 0);

export default function Inventory() {
  const state = useLoad(() => get('/api/inventory'));
  const [buying, setBuying] = useState(null); // null, 'form' or 'scan'
  const t = state.data?.totals;
  return (
    <div className="page">
      <PageHead title="Inventory" sub={t ? `${plural(t.rolls, 'roll')} in stock${t.value_cents ? ` worth ${money(t.value_cents)}` : ''}` : ' '}>
        <button onClick={() => setBuying('scan')}>Scan a box</button>
        <button className="primary" onClick={() => setBuying('form')}>Add purchase</button>
      </PageHead>
      <Loading state={state}>
        {({ groups, rolls }) => (groups.length === 0
          ? <div className="card"><Empty icon="box" action={<button className="primary" onClick={() => setBuying('form')}>Add purchase</button>}>Nothing in stock. Add the film you've bought to see what's left and what expires first.</Empty></div>
          : <><ExpiryScale rolls={rolls} /><Stock groups={groups} rolls={rolls} reload={state.reload} /></>)}
      </Loading>
      {buying && <PurchaseDialog scan={buying === 'scan'} onClose={() => setBuying(null)} onAdded={state.reload} />}
    </div>
  );
}

/** When unexpired film runs out, on a scale of months. Canisters that would overlap are left off; their line stays. */
function ExpiryScale({ rolls }) {
  const [ref, width] = useWidth();
  const at = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
  const today = new Date(), now = today.getFullYear() * 12 + today.getMonth();
  const points = [...Map.groupBy(rolls.filter((r) => r.expires_on && r.expiry_state !== 'expired'), (r) => `${r.expires_on.slice(0, 7)} ${r.stock_id} ${r.format}`).values()]
    .map((rs) => ({ roll: rs[0], count: rs.length, at: at(rs[0].expires_on) })).sort((a, b) => a.at - b.at);
  if (points.length < 2) return null;
  const months = Math.max(12, Math.ceil((points.at(-1).at - now) / 6) * 6);
  const step = [6, 12, 24, 60].find((m) => (width / months) * m >= 84) || 120, tick = months > 60 ? 12 : months > 36 ? 3 : 1;
  const x = (m) => `${((m - now) / months) * 100}%`;
  let last = -Infinity;
  return (
    <section>
      <h2>Shoot {stockName(points[0].roll)} first</h2>
      <div className="scale expiry num" ref={ref}>
        {Array.from({ length: Math.floor(months / tick) + 1 }, (_, i) => i * tick).map((m) => <i key={m} className={m % step ? '' : 'long'} style={{ left: x(now + m) }} />)}
        {Array.from({ length: Math.floor(months / step) + 1 }, (_, i) => i * step).map((m) => <span key={m} className={m === months ? 'last' : ''} style={{ left: x(now + m) }}>{m ? month(`${Math.floor((now + m) / 12)}-${String(((now + m) % 12) + 1).padStart(2, '0')}`) : 'Now'}</span>)}
        {width > 0 && points.map((p, i) => {
          const px = ((p.at - now) / months) * width, shown = px - last >= 38;
          if (shown) last = px;
          const what = `${plural(p.count, 'roll')} of ${stockName(p.roll)}, ${month(p.roll.expires_on)}`;
          return <a key={i} href={`#/rolls/${p.roll.id}`} className={i ? '' : 'first'} style={{ left: x(p.at) }} title={what} aria-label={what}>{shown && <Canister film={p.roll} format={p.roll.format} size={52} />}</a>;
        })}
        <u style={{ left: x(points[0].at) }} />
      </div>
    </section>
  );
}

function Stock({ groups, rolls, reload }) {
  const [open, setOpen] = useState({});
  return (
    <section className="card table-wrap">
      <table>
        <thead><tr><th>Film</th><th className="least">Format</th><th className="less">Stored</th><th>Rolls</th><th>Next expiry</th><th className="less">Value</th><th className="end"><span className="sr">Action</span></th></tr></thead>
        <tbody>
          {groups.map((g) => {
            const key = `${g.stock_id}-${g.format}`;
            const mine = rolls.filter((r) => r.stock_id === g.stock_id && r.format === g.format); // soonest expiry first
            const toggle = () => setOpen({ ...open, [key]: !open[key] });
            return (
              <Fragment key={key}>
                <tr className="click" onClick={toggle}>
                  <td><div className="film-cell" style={{ gap: 8 }}>
                    <button className="ghost icon-btn" style={{ width: 32, minHeight: 32 }} aria-expanded={!!open[key]} aria-label={`Each roll of ${g.manufacturer} ${g.name}`} onClick={(e) => { e.stopPropagation(); toggle(); }}><Icon name={open[key] ? 'down' : 'right'} size={18} /></button>
                    <div><strong>{g.manufacturer} {g.name}</strong><span className="muted small">{TYPE_LABEL[g.type]}, ISO {g.box_iso}</span></div>
                  </div></td>
                  <td className="least">{formatLabel(g.format)}</td>
                  <td className="less">{[...new Set(mine.map((r) => cap(r.storage)).filter(Boolean))].join(', ')}</td>
                  <td><span className="canisters"><strong>{g.count}</strong>{Array.from({ length: Math.min(8, g.count) }, (_, i) => <span key={i} className={i ? 'least' : ''}><Canister film={g} format={g.format} size={40} /></span>)}</span></td>
                  <td><ExpiryBadge state={g.expiry_state} date={g.soonest_expiry} /></td>
                  <td className="num less">{sum(mine) ? money(sum(mine)) : ''}</td>
                  <td className="end">{mine[0] && <NextStep roll={mine[0]} reload={reload} />}</td>
                </tr>
                {open[key] && mine.map((r) => (
                  <tr key={r.id} className="sub click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                    <td className="small" style={{ paddingLeft: 60 }}><a href={`#/rolls/${r.id}`}>Open roll</a> · <RollDate roll={r} k="purchased_on">{r.purchased_on ? `Bought ${day(r.purchased_on)}` : 'Add date bought'}</RollDate>{r.supplier ? ` · ${r.supplier}` : ''}</td>
                    <td className="small least">{r.exposures ? `${r.exposures} exp` : ''}</td>
                    <td className="small less">{cap(r.storage)}</td><td />
                    <td><RollDate roll={r} k="expires_on">{r.expires_on ? <ExpiryBadge state={r.expiry_state} date={r.expires_on} /> : <span className="small">Add expiry</span>}</RollDate></td>
                    <td className="num small less">{money(r.price_cents)}</td>
                    <td className="end"><NextStep roll={r} reload={reload} className="pill" /></td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
