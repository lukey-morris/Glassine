import { Fragment, useState } from 'react';
import { get } from '../api.js';
import { useLoad, useWidth, Loading, ExpiryBadge, PageHead, Empty } from '../ui.jsx';
import PurchaseDialog from '../PurchaseDialog.jsx';
import { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import { NextStep } from '../next.jsx';
import { money, formatLabel, TYPE_LABEL, month, day, plural } from '../format.js';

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
        <button className="primary" onClick={() => setBuying('form')}><Icon name="plus" size={18} />Add purchase</button>
      </PageHead>
      <Loading state={state}>
        {({ groups, rolls }) => (groups.length === 0
          ? <div className="card"><Empty icon="box" action={<button className="primary" onClick={() => setBuying('form')}>Add purchase</button>}>Nothing in stock. Add the film you've bought to see what's left and what expires first.</Empty></div>
          : <><ExpiryLine rolls={rolls} /><Stock groups={groups} rolls={rolls} reload={state.reload} /></>)}
      </Loading>
      {buying && <PurchaseDialog scan={buying === 'scan'} onClose={() => setBuying(null)} onAdded={state.reload} />}
    </div>
  );
}

/** When unexpired film runs out of date, on one line. Labels that would overlap are left off; the dot stays. */
function ExpiryLine({ rolls }) {
  const [ref, width] = useWidth();
  const at = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
  const points = [...Map.groupBy(rolls.filter((r) => r.expires_on && r.expiry_state !== 'expired'), (r) => `${r.expires_on.slice(0, 7)} ${r.stock_id}`).values()]
    .map((rs) => ({ name: rs[0].stock_name, maker: rs[0].stock_manufacturer, date: rs[0].expires_on, count: rs.length, at: at(rs[0].expires_on) }))
    .sort((a, b) => a.at - b.at);
  if (points.length < 2 || points[0].at === points.at(-1).at) return null;
  const span = points.at(-1).at - points[0].at;
  let last = -Infinity;
  const placed = points.map((p) => {
    const x = 64 + ((p.at - points[0].at) / span) * Math.max(0, width - 128);
    const label = x - last >= 128;
    if (label) last = x;
    return { ...p, x, label };
  });
  return (
    <section className="card">
      <h2>Shoot {points[0].maker} {points[0].name} first</h2>
      <div className="expiry" ref={ref}>
        {width > 0 && placed.map((p, i) => (
          <div key={i} className={i ? '' : 'first'} style={{ left: p.x }} title={`${plural(p.count, 'roll')} of ${p.maker} ${p.name}, ${month(p.date)}`}>
            {p.label && <><strong>{p.name}</strong><span className="muted small">{plural(p.count, 'roll')}</span><span className="rod" /><span className="mono">{month(p.date)}</span></>}
            <span className="dot" />
          </div>
        ))}
      </div>
    </section>
  );
}

function Stock({ groups, rolls, reload }) {
  const [open, setOpen] = useState({});
  return (
    <section className="card table-wrap">
      <table>
        <thead><tr><th>Film</th><th className="least">Format</th><th className="less">Stored</th><th>Rolls</th><th>Next expiry</th><th className="less">Value</th><th className="end">Action</th></tr></thead>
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
                    <div><strong>{g.manufacturer} {g.name}</strong><span className="muted small">{TYPE_LABEL[g.type]} · ISO {g.box_iso}</span></div>
                  </div></td>
                  <td className="least"><span className="badge code">{formatLabel(g.format)}</span></td>
                  <td className="less">{[...new Set(mine.map((r) => cap(r.storage)).filter(Boolean))].join(', ')}</td>
                  <td><span className="canisters"><strong>{g.count}</strong>{Array.from({ length: Math.min(8, g.count) }, (_, i) => <i key={i} className="least" />)}</span></td>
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
