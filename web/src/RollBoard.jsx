import { useRef, useState } from 'react';
import { enqueue, patch } from './api.js';
import { Spring } from './motion.js';
import { STATUS_LABEL, stockName, plural, todayLocal } from './format.js';
import { notify } from './toast.jsx';
import { finishRoll } from './next.jsx';
import ImportDialog from './pages/Import.jsx';
import Canister from './canister.jsx';
import { go } from './router.js';

const STAGES = ['loaded', 'exposed', 'at_lab', 'developed', 'scanned'];
const ONWARD = { loaded: ['exposed'], exposed: ['at_lab', 'developed'], at_lab: ['developed'], developed: ['scanned'], scanned: [] };
const MOST = 12; // of each stage, newest first; the list has them all
const changed = () => window.dispatchEvent(new Event('rolls-changed'));

/** Move a roll along with today's date, keeping what it needs to come back. */
async function moveOn(roll, to) {
  if (to === 'exposed') { await finishRoll(roll); return; }
  await enqueue('POST', `/api/rolls/${roll.id}/status`, { to, date: todayLocal() }, { wait: true });
  changed();
  notify(`${stockName(roll)}: ${STATUS_LABEL[to].toLowerCase()} today`, async () => {
    const { status, sent_on, returned_on, lab } = roll;
    try { await patch(`/api/rolls/${roll.id}`, { status, sent_on, returned_on, lab, note: 'Undone' }); changed(); } catch (e) { notify(`Couldn't undo: ${e.message}`); }
  });
}

/** Rolls laid out on the light table by how far along they are. Drag one to its next stage. */
export default function RollBoard({ rolls, onAll }) {
  const [over, setOver] = useState(null); // the stage a held roll would land in
  const [held, setHeld] = useState(null);
  const [importing, setImporting] = useState(null);
  const drop = async (roll, to) => {
    if (to === 'scanned') { setImporting(roll); return; }
    try { await moveOn(roll, to); } catch (e) { notify(e.message); }
  };
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>Drag a roll to its next stage. It's saved with today's date, and you can undo it.</p>
      <div className={`bed board ${held ? 'moving' : ''}`}>
        {STAGES.map((s) => {
          const mine = rolls.filter((r) => r.status === s);
          return (
            <section key={s} data-stage={s} className={`zone ${over === s ? 'over' : ''} ${held && !ONWARD[held].includes(s) && held !== s ? 'closed' : ''}`} aria-label={STATUS_LABEL[s]}>
              <h2>{STATUS_LABEL[s]} <span className="muted num">{mine.length || ''}</span></h2>
              {mine.slice(0, MOST).map((r) => <Piece key={r.id} roll={r} onHold={setHeld} onOver={setOver} onDrop={drop} />)}
              {mine.length > MOST && <button type="button" onClick={() => onAll(s)}>See all {mine.length}</button>}
            </section>
          );
        })}
      </div>
      {importing && <ImportDialog rollId={importing.id} onClose={() => setImporting(null)} onDone={() => { const { id } = importing; setImporting(null); changed(); go(`/rolls/${id}`); }} />}
    </>
  );
}

function Piece({ roll: r, onHold, onOver, onDrop }) {
  const el = useRef(null), hand = useRef(null), moved = useRef(false);
  const place = useRef(null);
  place.current ??= ['x', 'y'].map(() => new Spring(0, { ms: 380, eps: 0.2, paint: () => {
    const [x, y] = place.current;
    if (el.current) el.current.style.transform = x.x || y.x ? `translate(${x.x}px, ${y.x}px)` : '';
  } }));
  const zoneAt = (e) => {
    const s = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.matches('.zone'))?.dataset.stage;
    return ONWARD[r.status].includes(s) ? s : null;
  };
  const down = (e) => {
    moved.current = false;
    if (e.button || !ONWARD[r.status].length) return;
    const [x, y] = place.current;
    x.stop(); y.stop();
    hand.current = { x: e.clientX - x.x, y: e.clientY - y.x };
  };
  const move = (e) => {
    const h = hand.current;
    if (!h) return;
    const dx = e.clientX - h.x, dy = e.clientY - h.y;
    if (!moved.current) {
      if (Math.hypot(dx, dy) < 6) return;
      moved.current = true;
      el.current.setPointerCapture(e.pointerId);
      onHold(r.status);
    }
    place.current[0].set(dx); place.current[1].set(dy);
    onOver(zoneAt(e));
  };
  const up = (e) => {
    if (!hand.current) return;
    hand.current = null;
    if (!moved.current) return;
    const to = e.type === 'pointerup' ? zoneAt(e) : null;
    onHold(null); onOver(null);
    place.current.forEach((s) => s.go(0)); // it goes back, unless the list says it now belongs elsewhere
    if (to) onDrop(r, to);
  };
  return (
    <div ref={el} className={`piece ${ONWARD[r.status].length ? 'loose' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); } }}>
      <Canister film={r} format={r.format} size={92} />
      <div>
        <a href={`#/rolls/${r.id}`} draggable={false}>{stockName(r)}</a>
        <span className="muted">{r.camera_names || r.camera_name}{(r.camera_names || r.camera_name) && <br />}{r.status === 'loaded' && r.log_mode !== 'roll_only' ? `${r.frame_count} of ${r.exposures ?? '?'}` : r.code || (r.scan_count ? plural(r.scan_count, 'scan') : '')}</span>
      </div>
    </div>
  );
}
