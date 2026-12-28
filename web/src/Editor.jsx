// The Edit screen: light, colour, detail and crop for a roll's scans, and saved looks. An edit is only settings kept in the
// library, so the scan's file never changes. What an edit holds: server/src/develop.js.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CROP_KEYS, FLAT, NONE, RATIOS, bend, clamp, cropOf, inside, lookOf, most, plain, sizeOf } from '../../server/src/develop.js';
import { get, post, put, del } from './api.js';
import { Darkroom } from './darkroom.js';
import { edited, original } from './pictures.js';
import { ErrorBox, Modal } from './ui.jsx';
import { clearToast, notify } from './toast.jsx';
import Icon from './icons.jsx';

const LIGHT = [['ex', 'Exposure', -2, 2, .05], ['co', 'Contrast'], ['hi', 'Highlights'], ['sh', 'Shadows']];
const COLOUR = [['te', 'Temperature'], ['ti', 'Tint'], ['sa', 'Saturation'], ['to', 'Tone, cool to warm']];
const DETAIL = [['sp', 'Sharpening', 0], ['gr', 'Grain', 0], ['gs', 'Grain size', 0]];
const TABS = { light: 'Light', colour: 'Colour', detail: 'Detail', crop: 'Crop', looks: 'Looks' };
const SPOTS = ['blacks', 'shadows', 'midtones', 'highlights', 'whites'];
const SIZES = [['Full size', null], ['2048 px', 2048], ['1080 px', 1080]];

const copy = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const signed = (v, digits = 0, plus = '+') => `${v > 0 ? plus : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;
const blend = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

/** A scan's height for a width of 1, from the sharpest copy loaded. */
const shapeOf = (room, id) => (room?.scans.get(`${id} large`) || room?.scans.get(`${id}`))?.shape;

/** A scale with a needle to drag. Double-click puts it back. */
function Slide({ label, value, min = -100, max = 100, step = 1, rest = 0, say = (v) => signed(v), onChange, onDone }) {
  return (
    <div className={`slide-set ${min < 0 ? '' : 'from-end'} ${value === rest ? '' : 'set'}`} onDoubleClick={() => { onChange(rest); onDone(); }}>
      <label><span>{label}</span><output className="num">{say(value)}</output>
        <span className="track"><i style={{ left: `${((value - min) / (max - min)) * 100}%` }} />
          <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={say(value)} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} onBlur={onDone} />
        </span>
      </label>
    </div>
  );
}

function Curve({ value, onChange, onDone }) {
  const box = useRef(null), hand = useRef(null), f = bend(value);
  const put_ = (i, v) => onChange(value.map((p, n) => (n === i ? Math.round(clamp(v, i ? value[i - 1] : 0, i < 4 ? value[i + 1] : 1) * 1000) / 1000 : p)));
  return (
    <div className="curve" ref={box}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path className="flat" d="M0 100L100 0" /><path d={`M${Array.from({ length: 41 }, (_, i) => `${i * 2.5} ${(100 - f(i / 40) * 100).toFixed(2)}`).join('L')}`} /></svg>
      {value.map((v, i) => (
        <button key={SPOTS[i]} type="button" role="slider" aria-label={`Tone curve, ${SPOTS[i]}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-orientation="vertical" style={{ left: `${i * 25}%`, top: `${100 - v * 100}%` }}
          onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.focus({ focusVisible: false }); e.currentTarget.setPointerCapture(e.pointerId); hand.current = { y: e.clientY, v }; }}
          onPointerMove={(e) => { const h = hand.current; if (h) put_(i, h.v - (e.clientY - h.y) / box.current.clientHeight); }}
          onPointerUp={() => { hand.current = null; onDone(); }} onPointerCancel={() => { hand.current = null; onDone(); }}
          onKeyDown={(e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); put_(i, v + d * .01); } }} onKeyUp={onDone} />
      ))}
    </div>
  );
}

/** A small live picture of one frame. */
function Thumb({ room, id, edit, tall, tick }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const s = room.scans.get(`${id}`);
    if (!s) return;
    const r = cropOf(edit, s.shape), h = tall * 2, sc = h / r.h;
    room.paint(ref.current, `${id}`, edit, { w: Math.max(8, Math.round(r.w * sc)), h, sc, mid: r });
  }, [room, id, edit, tall, tick]);
  return <canvas ref={ref} style={{ height: tall }} />;
}

/**
 * frames: [{ id, path, title, edit }]. onClose(index, changed) runs once everything is saved;
 * changed says whether anything was.
 */
export default function Editor({ frames, index, onClose }) {
  const [at, setAt] = useState(index);
  const [tab, setTab] = useState('light');
  const [edits, setEdits] = useState(() => new Map(frames.map((f) => [f.id, { ...NONE, ...copy(f.edit || {}) }])));
  const [before, setBefore] = useState(false);
  const [near, setNear] = useState(null); // the spot in the middle when looking close up
  const [error, setError] = useState(null);
  const [looks, setLooks] = useState([]);
  const [dialog, setDialog] = useState(null); // copy, look or export
  const [tick, loaded] = useReducer((n) => n + 1, 0);
  const [, redraw] = useReducer((n) => n + 1, 0); // when only the book has changed, for Undo and Redo
  const [room, setRoom] = useState(null);
  const root = useRef(null), stage = useRef(null), view = useRef(null), box = useRef(null), strip = useRef(null);
  const live = useRef(null), scale = useRef(1), hand = useRef(null);
  // What's saved, being saved, and to go back to. Outside React, as saving carries on between drawings.
  const book = useRef(null);
  book.current ??= { last: edits, past: [], next: [], stored: new Map(frames.map((f) => [f.id, f.edit ? { ...NONE, ...f.edit } : { ...NONE }])), changed: false, timer: 0, saving: Promise.resolve() };

  const frame = frames[at], e = edits.get(frame.id), shape = shapeOf(room, frame.id);
  const cropping = tab === 'crop' && !before;
  live.current = { edits, at, e, shape, cropping, near };

  /* ---- Changing, undoing, saving ---- */
  const change = (fields, ids = [frame.id]) => {
    setBefore(false);
    const m = new Map(live.current.edits);
    for (const id of ids) m.set(id, { ...m.get(id), ...fields });
    live.current.edits = m; setEdits(m);
  };
  const save = useCallback(() => {
    const b = book.current;
    clearTimeout(b.timer);
    b.saving = b.saving.catch(() => {}).then(async () => {
      const todo = frames.filter((f) => !same(b.last.get(f.id), b.stored.get(f.id)));
      if (!todo.length) return;
      const now = b.last;
      await put('/api/scans/edits', { edits: Object.fromEntries(todo.map((f) => { const x = now.get(f.id); return [f.id, plain(x) ? null : { ...x, shape: live.current.shapes(f.id) ?? x.shape }]; })) });
      for (const f of todo) { b.stored.set(f.id, now.get(f.id)); edited(f.id, f.path); }
      b.changed = true;
      setError(null);
    });
    b.saving.catch(setError);
    return b.saving;
  }, [frames]);
  live.current.shapes = (id) => shapeOf(room, id);
  const settle = (next) => {
    const b = book.current;
    b.last = next; clearTimeout(b.timer); b.timer = setTimeout(save, 500);
  };
  /** A change is finished: it can be undone, and is saved. */
  const done = () => {
    const b = book.current, all = live.current.edits;
    if (all !== b.last && frames.some((f) => !same(all.get(f.id), b.last.get(f.id)))) { b.past.push([b.last, live.current.at]); b.next = []; settle(all); redraw(); }
  };
  const step = (from, to) => {
    const b = book.current, p = b[from].pop();
    if (!p) return;
    b[to].push([b.last, live.current.at]);
    settle(p[0]); live.current.edits = p[0]; setEdits(p[0]); setAt(p[1]); setBefore(false); clearToast();
  };
  const undo = () => step('past', 'next'), redo = () => step('next', 'past');
  const go = (i) => { if (i < 0 || i >= frames.length || i === at) return; setAt(i); setBefore(false); setNear(null); };
  const leave = async () => { done(); try { await save(); onClose(live.current.at, book.current.changed); } catch { /* the error shows, and nothing is lost */ } };

  /* ---- Loading ---- */
  useLayoutEffect(() => {
    let r;
    try { r = new Darkroom(); } catch (err) { setError(err); return undefined; }
    setRoom(r);
    root.current.focus({ preventScroll: true });
    get('/api/looks', { cache: false }).then(setLooks, setError);
    (async () => { // small pictures for the strip, a few at a time
      const next = frames.values();
      await Promise.all([1, 2, 3, 4].map(async () => { for (const f of next) { if (r.closed) return; if (await r.load(`${f.id}`, original(f.id, 'thumb')).catch(() => false)) loaded(); } }));
    })();
    return () => { r.close(); clearTimeout(book.current.timer); };
  }, [frames]);
  useEffect(() => {
    if (!room) return undefined;
    let here = true;
    const name = `${frame.id} large`;
    const fetchIt = async () => {
      try {
        if (await room.load(`${frame.id}`, original(frame.id, 'thumb')) && here) loaded();
        if (here && await room.load(name, original(frame.id, 'large')) && here) loaded();
        await new Promise((ok) => setTimeout(ok, 400));
        if (here && await room.load(name, original(frame.id, 'close')) && here) loaded();
      } catch (err) { if (here) setError(err); }
    };
    fetchIt();
    return () => { here = false; room.forget(name); };
  }, [room, frame.id]);
  useEffect(() => { strip.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [at, tick]);

  /* ---- Drawing ---- */
  const [size, setSize] = useState([0, 0]);
  useLayoutEffect(() => {
    const o = new ResizeObserver(() => setSize([stage.current.clientWidth, stage.current.clientHeight]));
    o.observe(stage.current);
    return () => o.disconnect();
  }, []);
  const crop = useMemo(() => shape && cropOf(e, shape), [e, shape]);
  useLayoutEffect(() => {
    const [W, H] = size, d = Math.min(window.devicePixelRatio || 1, 2);
    if (!room || !shape || !W || !H) return;
    const name = room.scans.has(`${frame.id} large`) ? `${frame.id} large` : `${frame.id}`, pad = W < 700 ? 16 : 40, room_ = [W - pad * 2, H - pad * 2];
    const all = before ? NONE : e, S = before || cropping ? sizeOf(all, shape) : [crop.w, crop.h];
    let sc = Math.min(room_[0] / S[0], room_[1] / S[1]), mid = before || cropping ? { x: 0, y: 0 } : { x: crop.x, y: crop.y };
    if (near && !cropping && !before) {
      sc *= 2.5;
      const lx = Math.max(0, crop.w / 2 - W / 2 / sc), ly = Math.max(0, crop.h / 2 - H / 2 / sc);
      mid = { x: crop.x + clamp(near.x, -lx, lx), y: crop.y + clamp(near.y, -ly, ly) };
    }
    scale.current = sc;
    room.paint(view.current, name, all, { w: Math.round(W * d), h: Math.round(H * d), sc: sc * d, mid, part: cropping || before ? null : { w: S[0] + 2 * Math.abs(mid.x - crop.x), h: S[1] + 2 * Math.abs(mid.y - crop.y) } });
    if (cropping) Object.assign(box.current.style, { left: `${W / 2 + (crop.x - crop.w / 2) * sc}px`, top: `${H / 2 + (crop.y - crop.h / 2) * sc}px`, width: `${crop.w * sc}px`, height: `${crop.h * sc}px` });
  }, [room, tick, size, e, shape, crop, before, cropping, near, frame.id]);

  /* ---- Close up: click to go in or out, drag to look around ---- */
  const look = {
    onPointerDown: (ev) => { if (ev.button || cropping || before || !crop) return; ev.currentTarget.setPointerCapture(ev.pointerId); hand.current = { x: ev.clientX, y: ev.clientY, near, moved: false }; },
    onPointerMove: (ev) => {
      const h = hand.current;
      if (!h) return;
      const dx = ev.clientX - h.x, dy = ev.clientY - h.y;
      if (Math.hypot(dx, dy) > 5) h.moved = true;
      if (h.moved && h.near) {
        const lim = (v, side, room_) => { const l = Math.max(0, side / 2 - room_ / 2 / scale.current); return clamp(v, -l, l); };
        setNear({ x: lim(h.near.x - dx / scale.current, crop.w, size[0]), y: lim(h.near.y - dy / scale.current, crop.h, size[1]) });
      }
    },
    onPointerUp: (ev) => {
      const h = hand.current;
      hand.current = null;
      if (!h || h.moved) return;
      const b = stage.current.getBoundingClientRect();
      setNear(near ? null : { x: (ev.clientX - b.left - b.width / 2) / scale.current, y: (ev.clientY - b.top - b.height / 2) / scale.current });
    },
    onPointerCancel: () => { hand.current = null; },
  };

  /* ---- Crop ---- */
  const reach = (from, to) => { const S = sizeOf(e, shape); return blend(from, to, most((k) => inside(blend(from, to, k), e.an, S))); };
  const ratio = () => { if (e.ratio === 'Free') return 0; const S = sizeOf(e, shape); if (e.ratio === 'Original') return S[0] / S[1]; return crop.w >= crop.h ? RATIOS[e.ratio] : 1 / RATIOS[e.ratio]; };
  const pickRatio = (n) => {
    const S = sizeOf(e, shape), k = S[0] >= S[1] ? RATIOS[n] : 1 / RATIOS[n], w = Math.min(S[0], S[1] * k);
    change({ ratio: n, c: n === 'Original' ? null : n === 'Free' ? crop : { x: 0, y: 0, w, h: w / k } }); done();
  };
  const turn = (d) => { const { c } = e; change({ q: (e.q + (e.fl ? -d : d) + 4) % 4, c: c && { x: d > 0 ? -c.y : c.y, y: d > 0 ? c.x : -c.x, w: c.h, h: c.w } }); done(); };
  const flip = () => { change({ fl: 1 - e.fl, an: -e.an || 0, c: e.c && { ...e.c, x: -e.c.x } }); done(); };
  const SMALL = 80;
  const drag = {
    onPointerDown: (ev) => { if (ev.button) return; ev.preventDefault(); ev.currentTarget.focus({ focusVisible: false }); ev.currentTarget.setPointerCapture(ev.pointerId); hand.current = { corner: ev.target.dataset.corner, x: ev.clientX, y: ev.clientY, r: crop, k: ratio() }; },
    onPointerMove: (ev) => {
      const h = hand.current;
      if (!h) return;
      const { r, k, corner } = h, dx = (ev.clientX - h.x) / scale.current, dy = (ev.clientY - h.y) / scale.current;
      if (!corner) { const a = reach(r, { ...r, x: r.x + dx }); change({ c: reach(a, { ...a, y: r.y + dy }) }); return; }
      const sx = corner[1] === 'e' ? 1 : -1, sy = corner[0] === 's' ? 1 : -1, min = SMALL / scale.current;
      let w = Math.max(Math.min(min, r.w), r.w + dx * sx), t = Math.max(Math.min(min, r.h), r.h + dy * sy);
      if (k) { w = Math.max(w, t * k); t = w / k; }
      change({ c: reach(r, { x: r.x + (sx * (w - r.w)) / 2, y: r.y + (sy * (t - r.h)) / 2, w, h: t }) });
    },
    onPointerUp: () => { hand.current = null; done(); }, onPointerCancel: () => { hand.current = null; done(); },
    onKeyDown: (ev) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (!d) return;
      ev.preventDefault(); ev.stopPropagation();
      const n = 8 / scale.current, k = ratio();
      let to = { ...crop, x: crop.x + d[0] * n, y: crop.y + d[1] * n };
      if (ev.shiftKey) {
        let w = crop.w + d[0] * n, h = crop.h - d[1] * n;
        if (k) { w = crop.w + (d[0] - d[1]) * n; h = w / k; }
        if (Math.min(w, h) < SMALL / scale.current) return;
        to = { ...crop, w, h };
      }
      change({ c: reach(crop, to) });
    },
    onKeyUp: done,
  };

  /* ---- Keys ---- */
  const keys = useRef(null);
  keys.current = (ev) => {
    if (document.querySelector('.modal-back:not(.leaving)')) return;
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.getAttribute('role') === 'slider';
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') { if (ev.shiftKey) redo(); else undo(); }
    else if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    else if (ev.key === 'Escape') { if (near) setNear(null); else leave(); }
    else if (ev.key === '\\') setBefore((b) => !b && !plain(e));
    else if (!typing && ev.key === 'ArrowRight') go(at + 1);
    else if (!typing && ev.key === 'ArrowLeft') go(at - 1);
    else return;
    ev.preventDefault();
  };
  useEffect(() => { const k = (ev) => keys.current(ev); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);

  /* ---- Looks and copying ---- */
  const wear = (settings) => ({ ...e, ...lookOf({ ...NONE, ...settings }) });
  const useLook = (l) => { change(lookOf({ ...NONE, ...copy(l.settings) })); done(); };
  const dropLook = async (l) => {
    try {
      await del(`/api/looks/${l.id}`); setLooks((all) => all.filter((x) => x.id !== l.id));
      notify(`Deleted ${l.name}`, () => post('/api/looks', l).then((b) => setLooks((all) => [...all, b].sort((p, q) => q.id - p.id)), setError));
    } catch (err) { setError(err); }
  };
  const copyTo = (ids, { light, crop: cut }) => {
    const from = copy(e), fields = Object.fromEntries(Object.entries(from).filter(([k]) => k !== 'shape' && (CROP_KEYS.includes(k) ? cut : light)));
    change(fields, ids); done(); setDialog(null);
    notify(`Copied to ${plural(ids.length, 'frame')}`, undo);
  };
  const sliders = (list) => list.map(([k, label, min, max, st]) => (
    <Slide key={k} label={label} min={min} max={max} step={st} value={e[k]} rest={NONE[k]} say={(v) => (k === 'ex' ? signed(v, 2) : signed(v, 0, min === 0 ? '' : '+'))} onChange={(v) => change({ [k]: v })} onDone={done} />
  ));
  const looked = !same(lookOf(e), lookOf(NONE)), b = book.current;

  return createPortal(
    <div className="editor" ref={root} tabIndex={-1} role="dialog" aria-label={`Edit ${frame.title}`}>
      <div className="ed-top">
        <strong>{frame.title}</strong><span className="muted num">{at + 1} of {frames.length}</span>
        <div className="row">
          <button type="button" className="icon-btn" disabled={!b.past.length} onClick={undo} aria-label="Undo" title="Undo"><Icon name="undo" /></button>
          <button type="button" className="icon-btn ed-redo" disabled={!b.next.length} onClick={redo} aria-label="Redo" title="Redo"><Icon name="undo" /></button>
          <button type="button" aria-pressed={before} disabled={plain(e) && !before} onClick={() => setBefore(!before)}>{before ? 'After' : 'Before'}</button>
          <button type="button" onClick={() => { clearToast(); setDialog('export'); }}>Export</button>
          <button type="button" className="primary" onClick={leave}>Done</button>
        </div>
      </div>
      <div className={`ed-stage ${near ? 'near' : ''}`} ref={stage}>
        <canvas ref={view} role="img" aria-label={`${frame.title}, ${before ? 'before editing' : 'as edited'}`} {...look} />
        <div className="ed-crop" ref={box} hidden={!cropping || !crop} tabIndex={0} role="group" aria-label="Crop. Arrow keys move it, Shift and arrow keys resize it." {...drag}>{['nw', 'ne', 'sw', 'se'].map((c) => <s key={c} data-corner={c} />)}</div>
        {before && <div className="ed-tag small">Before</div>}
        {error && <div className="ed-error"><ErrorBox error={error} /></div>}
      </div>
      <div className="ed-strip num" ref={strip}>
        {room && frames.map((f, i) => (
          <button key={f.id} type="button" aria-current={i === at} aria-label={`${f.title}${plain(edits.get(f.id)) ? '' : ', edited'}`} onClick={() => go(i)}>
            <Thumb room={room} id={f.id} edit={edits.get(f.id)} tall={56} tick={room.scans.has(`${f.id}`)} /><span>{f.title.replace(/^Frame /, '')}{plain(edits.get(f.id)) ? '' : ' edited'}</span>
          </button>
        ))}
      </div>
      <div className="ed-panel">
        <div className="tabs" role="group" aria-label="Tools">{Object.entries(TABS).map(([k, l]) => <button key={k} type="button" className={tab === k ? 'active' : ''} aria-pressed={tab === k} onClick={() => { setTab(k); setBefore(false); }}>{l}</button>)}</div>
        <div className="ed-pane">
          {tab === 'light' && <>{sliders(LIGHT)}<div className="lbl">Tone curve</div><Curve value={e.cu} onChange={(cu) => change({ cu })} onDone={done} />
            <div className="row spread lbl curve-ends"><span>Dark</span><button type="button" className="small" disabled={same(e.cu, FLAT)} onClick={() => { change({ cu: FLAT }); done(); }}>Straight line</button><span>Bright</span></div></>}
          {tab === 'colour' && <><div className="chips" role="group" aria-label="Colour or black and white">{[['Colour', 0], ['Black and white', 1]].map(([l, v]) => <button key={v} type="button" className={e.bw === v ? 'on' : ''} aria-pressed={e.bw === v} onClick={() => { change({ bw: v }); done(); }}>{l}</button>)}</div>
            {sliders(COLOUR.filter(([k]) => k !== (e.bw ? 'sa' : 'to')))}</>}
          {tab === 'detail' && <>{sliders(DETAIL.filter(([k]) => k !== 'gs' || e.gr))}<p className="small muted">Click the picture to see it close up, then drag it around.</p></>}
          {tab === 'crop' && shape && <>
            <Slide label="Straighten" min={-15} max={15} step={.1} value={e.an} say={(v) => `${signed(v, 1, '')}°`} onChange={(an) => change({ an })} onDone={done} />
            <div className="lbl">Shape</div><div className="chips">{Object.keys(RATIOS).map((n) => <button key={n} type="button" className={e.ratio === n ? 'on' : ''} aria-pressed={e.ratio === n} onClick={() => pickRatio(n)}>{n}</button>)}</div>
            <div className="lbl">Turn</div><div className="row"><button type="button" onClick={() => turn(-1)}>Left</button><button type="button" onClick={() => turn(1)}>Right</button><button type="button" onClick={flip}>Flip</button></div></>}
          {tab === 'looks' && <><button type="button" className="primary" disabled={!looked} onClick={() => { clearToast(); setDialog('look'); }}>Save this edit as a look</button>
            {!looks.length && <p className="muted small">Save light, colour and detail under a name, then use them on any frame.</p>}
            <div className="ed-looks">{room && looks.map((l) => (
              <div key={l.id}><button type="button" onClick={() => useLook(l)}><Thumb room={room} id={frame.id} edit={wear(l.settings)} tall={88} tick={tick} /><span>{l.name}</span></button>
                <button type="button" className="icon-btn" aria-label={`Delete ${l.name}`} onClick={() => dropLook(l)}><Icon name="x" size={16} /></button></div>
            ))}</div></>}
        </div>
        <div className="row spread ed-foot">
          <button type="button" disabled={plain(e)} onClick={() => { change({ ...NONE }); done(); notify(`${frame.title} is back to the scan`, undo); }}>Reset</button>
          <button type="button" disabled={frames.length < 2} onClick={() => { clearToast(); setDialog('copy'); }}>Copy to other frames</button>
        </div>
      </div>
      {dialog === 'copy' && <CopyDialog room={room} frames={frames} edits={edits} from={frame} onCopy={copyTo} onClose={() => setDialog(null)} />}
      {dialog === 'look' && <LookDialog settings={lookOf(e)} onSaved={(l) => { setLooks([l, ...looks]); setDialog(null); notify(`Saved ${l.name}`); }} onClose={() => setDialog(null)} />}
      {dialog === 'export' && <ExportDialog frame={frame} changed={frames.filter((f) => !plain(edits.get(f.id)))} save={save} onClose={() => setDialog(null)} />}
    </div>, document.body);
}

function CopyDialog({ room, frames, edits, from, onCopy, onClose }) {
  const others = frames.filter((f) => f.id !== from.id);
  const [to, setTo] = useState(() => others.map((f) => f.id));
  const [what, setWhat] = useState({ light: true, crop: false });
  return (
    <Modal title={`Copy the edit from ${from.title.replace(/^F/, 'f')}`} onClose={onClose}>
      <div className="row"><button type="button" className="small" onClick={() => setTo(to.length === others.length ? [] : others.map((f) => f.id))}>{to.length === others.length ? 'Select none' : 'Select all'}</button></div>
      <div className="ed-to num">{others.map((f) => (
        <label key={f.id}><Thumb room={room} id={f.id} edit={edits.get(f.id)} tall={64} tick={room.scans.has(`${f.id}`)} /><span>{f.title.replace(/^Frame /, '')}</span>
          <input type="checkbox" checked={to.includes(f.id)} onChange={(ev) => setTo(ev.target.checked ? [...to, f.id] : to.filter((x) => x !== f.id))} /></label>
      ))}</div>
      <label className="check"><input type="checkbox" checked={what.light} onChange={(ev) => setWhat({ ...what, light: ev.target.checked })} /> Light, colour and detail</label>
      <label className="check"><input type="checkbox" checked={what.crop} onChange={(ev) => setWhat({ ...what, crop: ev.target.checked })} /> Crop and straighten</label>
      <div className="row ed-end"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={!to.length || !(what.light || what.crop)} onClick={() => onCopy(to, what)}>Copy to {plural(to.length, 'frame')}</button></div>
    </Modal>
  );
}

function LookDialog({ settings, onSaved, onClose }) {
  const [name, setName] = useState(''), [error, setError] = useState(null);
  const submit = async (ev) => { ev.preventDefault(); try { onSaved(await post('/api/looks', { name, settings })); } catch (err) { setError(err); } };
  return (
    <Modal title="Save as a look" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label>Name<input autoFocus maxLength={60} value={name} onChange={(ev) => setName(ev.target.value)} /></label>
        <p className="small muted">Keeps light, colour and detail. The crop stays with the frame.</p>
        <ErrorBox error={error} />
        <div className="row ed-end"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!name.trim()}>Save look</button></div>
      </form>
    </Modal>
  );
}

function ExportDialog({ frame, changed, save, onClose }) {
  const [set, setSet] = useState({ who: 'one', type: 'jpeg', edge: null });
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [made, setMade] = useState(null);
  const list = set.who === 'one' ? [frame] : changed;
  const choose = (k, options) => <div className="chips">{options.map(([l, v]) => <button key={l} type="button" className={set[k] === v ? 'on' : ''} aria-pressed={set[k] === v} disabled={busy} onClick={() => { setSet({ ...set, [k]: v }); setMade(null); }}>{l}</button>)}</div>;
  const run = async () => {
    setBusy(true); setError(null);
    try { await save(); setMade(await post('/api/scans/export', { scan_ids: list.map((f) => f.id), type: set.type, edge: set.edge })); } catch (err) { setError(err); }
    setBusy(false);
  };
  const reveal = async () => { const st = await get('/api/settings', { cache: false }); if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${made.files[0]}`); };
  return (
    <Modal title="Export a finished copy" onClose={onClose}>
      <div className="lbl">Frames</div>{choose('who', [['This frame', 'one'], [`All edited frames (${changed.length})`, 'all']])}
      <div className="lbl">File type</div>{choose('type', [['JPEG', 'jpeg'], ['TIFF', 'tiff']])}
      <div className="lbl">Longest side</div>{choose('edge', SIZES)}
      <p className="small muted">Copies go in an Edited folder beside the scans, with the roll&apos;s camera, film, date and place written in. Your scans are never changed.</p>
      {made && <div className={made.failed.length ? 'notice' : 'notice good'} role="status">
        {made.files.length > 0 && <div>Saved {made.files.length === 1 ? made.files[0].split('/').pop() : plural(made.files.length, 'file')}. {window.glassine?.reveal && <button type="button" className="small" onClick={reveal}>Show in folder</button>}</div>}
        {made.failed.map((f) => <div key={f.path}>{f.path.split('/').pop()} wasn&apos;t exported: {f.error}</div>)}
      </div>}
      <ErrorBox error={error} />
      <div className="row ed-end"><button type="button" onClick={onClose}>{made ? 'Close' : 'Cancel'}</button>{!made && <button type="button" className="primary" disabled={busy || !list.length} onClick={run}>{busy ? 'Exporting…' : `Export ${plural(list.length, 'file')}`}</button>}</div>
    </Modal>
  );
}
