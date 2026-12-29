// Things you read or set, drawn like the inside of a viewfinder: thin lines, with a needle in the accent colour.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Spring, clamp } from './motion.js';

/** How far through a roll you are: a line for each frame and a needle at the last one logged. */
export function FrameScale({ done, total }) {
  const n = Math.max(total || 36, done, 1), step = n > 40 ? 12 : n > 12 ? 6 : n > 4 ? 3 : 1;
  const at = (i) => ({ left: `${(i / n) * 100}%` });
  return (
    <div className="scale num" role="img" aria-label={`${done} of ${total ?? 'an unknown number of'} frames logged`}>
      {Array.from({ length: n + 1 }, (_, i) => <i key={i} className={i % step ? '' : 'long'} style={at(i)} />)}
      {Array.from({ length: Math.floor(n / step) + 1 }, (_, i) => i * step).map((i) => <span key={i} style={at(i)}>{i}</span>)}
      <u style={at(done)} />
    </div>
  );
}

const SLOT = 96; // pixels between two values

/** A strip of values that slides under a fixed needle. Drag it, click a value, scroll or use the arrow keys. */
export function Dial({ label, options, value, onChange }) {
  const box = useRef(null), belt = useRef(null), at = useRef(null), hand = useRef(null);
  const index = Math.max(0, options.findIndex(([v]) => v === value));
  const now = useRef(null);
  now.current = { index, options, onChange };
  at.current ??= new Spring(index, { ms: 300, paint: () => { if (belt.current) belt.current.style.transform = `translateX(${-at.current.x * SLOT}px)`; } });
  const pick = (i, speed) => {
    const { options: all, index: was, onChange: tell } = now.current;
    const to = clamp(Math.round(i), 0, all.length - 1);
    at.current.go(to, speed);
    if (to !== was) tell(all[to][0]);
  };
  const count = options.length;
  const before = useRef(count);
  useLayoutEffect(() => {
    if (hand.current) return;
    // Half stops coming or going moves every value along, which isn't a turn of the dial.
    if (before.current !== count) { before.current = count; at.current.set(index); } else at.current.go(index);
    at.current.paint();
  }, [index, count]);
  useEffect(() => {
    const el = box.current;
    let sum = 0, last = 0;
    const wheel = (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; // up and down still scrolls the page
      e.preventDefault();
      if (e.timeStamp - last > 200) sum = 0;
      last = e.timeStamp; sum += e.deltaX * (e.deltaMode ? 16 : 1);
      const steps = Math.trunc(sum / 40);
      if (steps) { sum -= steps * 40; pick(now.current.index + steps); }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('wheel', wheel); at.current.stop(); };
  }, []);

  const down = (e) => {
    if (e.button) return;
    at.current.stop();
    hand.current = { x: e.clientX, from: at.current.x, moved: false, path: [[e.timeStamp, e.clientX]] };
    box.current.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    const h = hand.current;
    if (!h) return;
    if (Math.abs(e.clientX - h.x) > 4) h.moved = true;
    h.path.push([e.timeStamp, e.clientX]);
    while (h.path.length > 2 && e.timeStamp - h.path[0][0] > 80) h.path.shift();
    if (h.moved) at.current.set(clamp(h.from - (e.clientX - h.x) / SLOT, -0.4, options.length - 0.6));
  };
  const up = (e) => {
    const h = hand.current;
    if (!h) return;
    hand.current = null;
    if (!h.moved) { const r = box.current.getBoundingClientRect(); pick(at.current.x + (e.clientX - r.left - r.width / 2) / SLOT); return; }
    const [t, x] = h.path[0], still = e.type === 'pointercancel' || e.timeStamp - h.path.at(-1)[0] > 80;
    const speed = still ? 0 : (-(e.clientX - x) / Math.max(8, e.timeStamp - t)) * (1000 / SLOT);
    pick(at.current.x + speed * 0.12, speed);
  };
  const keys = (e) => {
    const to = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: options.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); pick(to); }
  };
  return (
    <div className="dial num" ref={box} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={options.length - 1} aria-valuenow={index} aria-valuetext={options[index][2] || options[index][1]}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys}>
      <div className="belt" ref={belt}>{options.map(([v, text], i) => <span key={String(v)} className={i === index ? 'on' : ''} style={{ left: i * SLOT }}>{text}</span>)}</div>
      <u />
    </div>
  );
}

/** "1/060", "3 s" or "0,5" as Glassine keeps it: "1/60", "3", "0.5". Null when it isn't a speed. */
export function readShutter(text) {
  const t = text.trim().replace(/,/g, '.').replace(/\s*(″|"|s|sec|seconds?)$/i, '');
  if (/^b(ulb)?$/i.test(t)) return 'B';
  const m = t.match(/^(?:1\s*\/\s*)?(\d+(?:\.\d+)?|\.\d+)$/), n = m && Number(m[1]);
  if (!(n > 0 && n <= 99999)) return null;
  return t.includes('/') && n !== 1 ? `1/${n}` : String(n);
}
/** "f/3.5" or "3,5" as a number. Null when it isn't an aperture. */
export function readAperture(text) {
  const m = text.trim().replace(',', '.').match(/^(?:f\s*\/?\s*)?(\d+(?:\.\d+)?|\.\d+)$/i), n = m && Math.round(Number(m[1]) * 100) / 100;
  return n > 0 && n <= 999 ? n : null;
}

/** For a value that isn't on the dial: a button that turns into a box to type it in. */
export function Other({ what, read, placeholder, wrong, onPick }) {
  const [text, setText] = useState(null); // null = closed
  const [bad, setBad] = useState(false);
  const close = () => { setText(null); setBad(false); };
  const use = (e) => {
    e.preventDefault();
    const v = read(text);
    if (v == null) { setBad(true); return; }
    close(); onPick(v);
  };
  if (text === null) return <button type="button" className="linkish" aria-label={`Other ${what}`} onClick={() => setText('')}>Other…</button>;
  return (
    <form className="other" onSubmit={use} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <input autoFocus aria-label={`Other ${what}`} aria-invalid={bad} placeholder={placeholder} value={text} onChange={(e) => { setText(e.target.value); setBad(false); }} />
      <button type="submit" className="primary">Use</button>
      <button type="button" onClick={close}>Cancel</button>
      {bad && <span className="small bad" role="alert">{wrong}</span>}
    </form>
  );
}

const THIRDS = Array.from({ length: 19 }, (_, i) => 9 - i); // +3 to -3 stops

/** Exposure compensation, on an upright line from +3 to -3 in thirds of a stop. */
export function CompLine({ value, onChange }) {
  const box = useRef(null), held = useRef(false);
  const third = clamp(Math.round((value || 0) * 3), -9, 9);
  const say = (n) => `${n > 0 ? '+' : ''}${(n / 3).toFixed(1)}`;
  const set = (n) => { const to = clamp(n, -9, 9); if (to !== third) onChange(to ? to / 3 : null); };
  const point = (e) => { const r = box.current.getBoundingClientRect(); set(Math.round(9 - ((e.clientY - r.top) / r.height) * 18)); };
  return (
    <div className="comp num" ref={box} role="slider" tabIndex={0} aria-label="Exposure compensation" aria-orientation="vertical" aria-valuemin={-3} aria-valuemax={3} aria-valuenow={+(third / 3).toFixed(2)} aria-valuetext={`${say(third)} EV`}
      title="Exposure compensation. Double-click for none."
      onPointerDown={(e) => { if (e.button) return; held.current = true; box.current.setPointerCapture(e.pointerId); point(e); }}
      onPointerMove={(e) => held.current && point(e)} onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }}
      onDoubleClick={() => set(0)}
      onKeyDown={(e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); set(third + d); } }}>
      {THIRDS.map((n, i) => <i key={n} className={n % 3 ? '' : 'long'} style={{ top: `${(i / 18) * 100}%` }} />)}
      {[3, 2, 1, 0, -1, -2, -3].map((v, i) => <span key={v} style={{ top: `${(i / 6) * 100}%` }}>{v > 0 ? '+' : ''}{v}</span>)}
      <u style={{ top: `${((9 - third) / 18) * 100}%` }} />
    </div>
  );
}
