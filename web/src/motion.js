// Movement. Everything runs on springs, because a spring can be sent somewhere else partway: it carries on from
// where it is, at the speed it has. They arrive without bouncing. With "Reduce motion" on, they jump to the end.
import { useLayoutEffect, useRef, useState } from 'react';

const still = typeof matchMedia === 'undefined' ? { matches: false } : matchMedia('(prefers-reduced-motion: reduce)');
const live = new Set();
let raf = 0, last = 0;

const frame = (now) => {
  const dt = Math.min(0.034, (now - last) / 1000);
  last = now;
  const paints = new Set(), done = [];
  for (const s of [...live]) { s.step(dt); paints.add(s.paint); if (s.x === s.to && !s.v) { live.delete(s); if (s.onRest) done.push(s); } }
  paints.forEach((p) => p?.());
  done.forEach((s) => s.onRest());
  raf = live.size ? requestAnimationFrame(frame) : 0;
};

/** A value that moves. `ms` is about how long it takes, `eps` how close counts as there. */
export class Spring {
  constructor(x, { ms = 300, eps = 0.002, paint, onRest } = {}) { Object.assign(this, { x, to: x, v: 0, w: 6600 / ms, eps, paint, onRest }); }

  step(dt) {
    const d = this.x - this.to, k = this.v + this.w * d, e = Math.exp(-this.w * dt);
    this.x = this.to + (d + k * dt) * e;
    this.v = (this.v - this.w * k * dt) * e;
    if (Math.abs(this.x - this.to) < this.eps && Math.abs(this.v) < this.eps * 20) { this.x = this.to; this.v = 0; }
  }

  /** Head for `to`, at speed `v` (per second) if given. */
  go(to, v) {
    this.to = to;
    if (v !== undefined) this.v = v;
    if (still.matches || (this.x === to && !this.v)) { this.set(to); this.onRest?.(); return; }
    live.add(this);
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  /** Be there now. */
  set(x) { this.stop(); this.x = this.to = x; this.paint?.(); }

  /** Stay where it is, as when a finger catches it. */
  stop() { live.delete(this); this.v = 0; this.to = this.x; }
}

export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Keeps something on the page while it leaves. Returns [value, ref]: draw `value` (the last one there was, or null once
 * it has gone) and put `ref` on its element. paint(element, 0 to 1) places it.
 */
export function usePresence(value, paint, ms) {
  const [held, setHeld] = useState(value);
  if (value && value !== held) setHeld(value);
  const ref = useRef(null);
  const spring = useRef(null);
  const on = !!value;
  useLayoutEffect(() => {
    if (!held) return;
    const s = spring.current ??= new Spring(0, { ms });
    s.paint = () => ref.current && paint(ref.current, s.x);
    s.onRest = () => { if (!s.to) setHeld(null); };
    if (ref.current) ref.current.inert = !on;
    if (s.to !== +on) { s.paint(); s.go(+on); } else s.paint();
  });
  useLayoutEffect(() => () => { spring.current?.stop(); spring.current = null; }, []);
  return [value || held, ref];
}

/** Places something that floats, growing out of its transform-origin. At rest it leaves no styles behind. */
export function grow(el, t, from = 0.7) {
  el.style.opacity = t === 1 ? '' : clamp(t * 1.6, 0, 1);
  el.style.transform = t === 1 ? '' : `scale(${mix(from, 1, t)})`;
}

// Where the last click was, so a dialog can come out of the button that opened it.
let clicked = null;
if (typeof window !== 'undefined') {
  window.addEventListener('click', (e) => {
    const r = e.target.closest?.('button, a, tr, figure, label')?.getBoundingClientRect();
    clicked = r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() } : null;
  }, true);
}

let leaving = null; // the dialog on its way out: { title, box, spring, from }

/** Dialogs come out of what was clicked and go back into it. `ref` is on the dimmed layer, the dialog is its first child. */
export function useDialogMotion(title) {
  const ref = useRef(null);
  const name = useRef(title);
  name.current = title;
  useLayoutEffect(() => {
    const back = ref.current;
    let from = null, x = 0, v = 0;
    if (leaving?.title === name.current) { ({ from } = leaving); ({ x, v } = leaving.spring); leaving.end(); } // opened again before it had gone
    if (!from) {
      const r = back.firstElementChild.getBoundingClientRect();
      from = clicked && performance.now() - clicked.at < 1000 ? { x: clicked.x - r.left - r.width / 2, y: clicked.y - r.top - r.height / 2, k: 0.35 } : { x: 0, y: 0, k: 0.92 };
    }
    const spring = new Spring(x, { ms: 300 });
    const place = (el) => () => {
      const t = spring.x, box = el.firstElementChild.style;
      el.style.setProperty('--dimmed', t);
      box.opacity = t === 1 ? '' : clamp(t * 2.2, 0, 1);
      box.transform = t === 1 ? '' : `translate(${from.x * (1 - t)}px, ${from.y * (1 - t)}px) scale(${mix(from.k, 1, t)})`;
    };
    spring.paint = place(back);
    spring.paint();
    spring.go(1, v);
    return () => {
      // React takes the dialog off the page at once, so a still copy of it makes the way back.
      leaving?.end();
      const copy = back.cloneNode(true);
      const was = back.querySelectorAll('input, select, textarea');
      copy.querySelectorAll('input, select, textarea').forEach((f, i) => { if (f.type !== 'file') f.value = was[i].value; if ('checked' in f) f.checked = was[i].checked; f.removeAttribute('name'); });
      copy.querySelectorAll('[id]').forEach((f) => f.removeAttribute('id'));
      copy.inert = true;
      copy.setAttribute('aria-hidden', 'true');
      copy.classList.add('leaving');
      const top = back.firstElementChild.scrollTop;
      document.body.append(copy);
      copy.firstElementChild.scrollTop = top;
      const end = () => { spring.stop(); copy.remove(); if (leaving?.spring === spring) leaving = null; };
      leaving = { title: name.current, spring, from, end };
      spring.paint = place(copy);
      spring.onRest = end;
      spring.go(0);
    };
  }, []);
  return ref;
}

/** Is a dialog open? One on its way out doesn't count. */
export const dialogOpen = () => !!document.querySelector('.modal-back:not(.leaving), .editor');

/* ---------- Swiping between frames ---------- */

/** How far a frame moves for a drag to `x`: past the first or last one it gives less and less. */
export function rubber(x, max, width) {
  const over = x < 0 ? x : x > max ? x - max : 0;
  return x - over + Math.sign(over) * (1 - 1 / ((Math.abs(over) * 0.55) / width + 1)) * width * 0.6;
}

/**
 * Which frame to settle on after letting go at `x` with speed `v`. A quick flick goes one on, a slow drag goes to the
 * nearest, and flicking again before the last one landed (`going` the same way to `index`) goes one more.
 */
export function landing({ x, v, stride, base, index, going, count }) {
  const to = Math.abs(v) > 900 && going === Math.sign(v) ? index + going : clamp(Math.round((x + v * 0.45) / stride), base - 1, base + 1);
  return clamp(to, 0, count - 1);
}
