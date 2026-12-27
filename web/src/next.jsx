import { useState } from 'react';
import { get, post, enqueue, patch } from './api.js';
import { useLoad, ErrorBox } from './ui.jsx';
import { stockName, nowLocal, day, plural, formatLabel } from './format.js';
import { go } from './router.js';
import { notify, clearToast } from './toast.jsx';
import Canister from './canister.jsx';
import PurchaseDialog from './PurchaseDialog.jsx';
import ImportDialog from './pages/Import.jsx';
import { MoveRollDialog } from './pages/Cameras.jsx';
import { StepDialog, LoadDialog } from './pages/Roll.jsx';

/** Finish a roll straight away, with Undo instead of asking first. */
export async function finishRoll(roll) {
  await enqueue('POST', `/api/rolls/${roll.id}/status`, { to: 'exposed', date: nowLocal() }, { wait: true });
  window.dispatchEvent(new Event('rolls-changed'));
  notify(`${stockName(roll)} finished`, async () => {
    try {
      await patch(`/api/rolls/${roll.id}`, { status: 'loaded', camera_id: roll.camera_id, finished_on: null, note: 'Undone' });
      window.dispatchEvent(new Event('rolls-changed'));
    } catch (e) { notify(`Couldn't undo: ${e.message}`); }
  });
}

/** Put a reminder away until it's about something new, with Undo. */
async function hideReminder(r) {
  const changed = () => window.dispatchEvent(new Event('rolls-changed'));
  try {
    const { about } = await post('/api/reminders/hide', { key: r.key });
    changed();
    notify(`${r.stock} marked as not needed`, async () => {
      try { await post('/api/reminders/hide', { key: about, hidden: false }); changed(); } catch (e) { notify(`Couldn't undo: ${e.message}`); }
    });
  } catch (e) { notify(e.message); }
}
const NotNeeded = ({ r }) => <button className="pill" onClick={() => hideReminder(r)}>Not needed</button>;

const STEP = { in_stock: 'Load', exposed: 'Send to lab', at_lab: 'Mark developed', developed: 'Import scans', scanned: 'Open' };

/** The one thing to do next with a roll, as a button, with the dialog it needs. */
export function NextStep({ roll, reload, className = 'primary pill' }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const done = () => { clearToast(); close(); reload(); }; // an older Undo may no longer fit
  const { status } = roll;
  const label = status !== 'loaded' ? STEP[status] : !roll.camera_id ? 'Load again' : roll.log_mode === 'roll_only' ? 'Finish' : 'Log frame';
  const act = () => {
    if (status === 'scanned') go(`/rolls/${roll.id}`);
    else if (label === 'Log frame') go(`/log/${roll.id}`);
    else if (label === 'Finish') finishRoll(roll);
    else setOpen(true);
  };
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <button className={status === 'scanned' ? 'pill' : className} onClick={act}>{label}</button>
      {open && status === 'in_stock' && <LoadDialog roll={roll} onClose={close} onDone={done} />}
      {open && status === 'loaded' && <MoveRollDialog roll={roll} onClose={close} onDone={done} />}
      {open && status === 'exposed' && <StepDialog roll={roll} to="at_lab" onClose={close} onDone={done} />}
      {open && status === 'at_lab' && <StepDialog roll={roll} to="developed" onClose={close} onDone={done} />}
      {open && status === 'developed' && <ImportDialog rollId={roll.id} onClose={close} onDone={() => { close(); go(`/rolls/${roll.id}`); reload(); }} />}
    </span>
  );
}

const waiting = {
  developed: (r) => [`${stockName(r)} is ready to scan`, `developed${r.returned_on ? ` ${day(r.returned_on)}` : ''}, no scans yet`],
  at_lab: (r) => [`${stockName(r)} is at ${r.lab && r.lab !== 'home' ? r.lab : 'the lab'}`, r.sent_on ? `sent ${day(r.sent_on)}` : 'waiting to come back'],
  exposed: (r) => [`${stockName(r)} is ready to develop`, r.finished_on ? `finished ${day(r.finished_on)}` : 'finished'],
};

/** Everything waiting on the person: rolls to send, develop or scan, film about to expire, and low stock. */
export function NeedsYou({ onChange }) {
  const state = useLoad(async () => {
    const [rolls, reminders, stock] = await Promise.all([get('/api/rolls?status=exposed,at_lab,developed'), get('/api/reminders'), get('/api/inventory')]);
    return { rolls, reminders, stock: stock.rolls };
  });
  const [all, setAll] = useState(false);
  const [home, setHome] = useState(null); // a roll developed at home
  const [buying, setBuying] = useState(null);
  const reload = () => { state.reload(); onChange(); };
  if (state.error) return <aside className="needs"><ErrorBox error={state.error} /></aside>;
  if (!state.data) return null;
  const { rolls, reminders, stock } = state.data;
  const items = [
    ...Object.keys(waiting).flatMap((s) => rolls.filter((r) => r.status === s)).map((r) => {
      const [title, sub] = waiting[r.status](r);
      return { key: r.id, film: r, format: r.format, title: <a href={`#/rolls/${r.id}`}>{title}</a>, sub: <>{r.code}, {sub}</>,
        action: <span className="row"><NextStep roll={r} reload={reload} />{r.status === 'exposed' && <button className="pill" onClick={() => setHome(r)}>Developed at home</button>}</span> };
    }),
    ...reminders.filter((r) => r.kind !== 'low').map((r) => {
      const roll = stock.find((x) => x.stock_id === r.stock_id && x.format === r.format && x.expires_on === r.expires_on);
      return { key: r.key, film: r.stock, format: r.format, bad: r.kind === 'expired', title: `${plural(r.count, 'roll')} of ${r.stock} ${r.kind === 'expired' ? 'just expired' : `expire${r.count === 1 ? 's' : ''} soon`}`, sub: day(r.expires_on),
        action: <span className="row">{roll && <NextStep roll={roll} reload={reload} />}<NotNeeded r={r} /></span> };
    }),
    ...reminders.filter((r) => r.kind === 'low').map((r) => ({ key: r.key, film: r.stock, format: r.format, title: `${r.left ? `${plural(r.left, 'roll')} of` : 'No'} ${r.stock} left`, sub: formatLabel(r.format),
      action: <span className="row"><button className="primary pill" onClick={() => setBuying(r)}>Add purchase</button><NotNeeded r={r} /></span> })),
  ];
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, 5);
  return (
    <aside className="needs" aria-label="Needs you">
      <h2>Needs you <span className="muted num">{items.length}</span></h2>
      <ul>
        {shown.map((i) => <li key={i.key} className={i.bad ? 'bad' : ''}><Canister film={i.film} format={i.format} /><div className="grow">{i.title}<div className="muted small num">{i.sub}</div></div>{i.action}</li>)}
      </ul>
      <footer className="row spread">
        {items.length > shown.length ? <button className="pill" onClick={() => setAll(true)}>Show all {items.length}</button> : <span />}
        {reminders.length > 0 && <a className="muted small" href="#/settings">Reminder settings</a>}
      </footer>
      {home && <StepDialog roll={home} to="developed" onClose={() => setHome(null)} onDone={() => { clearToast(); setHome(null); reload(); }} />}
      {buying && <PurchaseDialog preset={buying} onClose={() => setBuying(null)} onAdded={reload} />}
    </aside>
  );
}
