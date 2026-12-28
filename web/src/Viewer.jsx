// One frame at a time, filling the window. It grows out of its thumbnail and goes back into it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Spring, clamp, dialogOpen, grow, landing, mix, rubber, usePresence } from './motion.js';
import { MarkedImage } from './Marks.jsx';
import { Stars, FlagButtons, ratingKey } from './rating.jsx';
import Icon from './icons.jsx';

/** Where a picture really is inside its box: thumbnails are shown whole, with space around them. */
function pictureIn(img) {
  const r = img.getBoundingClientRect();
  const ratio = img.naturalWidth ? img.naturalWidth / img.naturalHeight : r.width / r.height;
  const w = Math.min(r.width, r.height * ratio);
  return { w, x: r.left + (r.width - w) / 2, y: r.top + (r.height - w / ratio) / 2 };
}

/**
 * items: [{ key, src, thumb, alt, marks }]. thumbOf(i) is the <img> on the page behind that frame i came from.
 * With onEdit it shows an Edit button. With onRate it also shows stars and Pick or Reject. Children go in a panel behind a Details button.
 * onLeave(i) runs as it starts to close, onClose once it has gone.
 */
export default function Viewer({ items, index, onIndex, onLeave, onClose, thumbOf, title, caption, rating, flag, onRate, onEdit, error, children }) {
  const [details, setDetails] = useState(false);
  const [near, setNear] = useState(index); // full-size pictures are made for the frames either side of this one
  const root = useRef(null), bg = useRef(null), stage = useRef(null), top = useRef(null), bottom = useRef(null);
  const slides = useRef(new Map());
  const now = useRef(null);
  const props = useRef(null);
  props.current = { items, index, onIndex, onLeave, onClose, thumbOf, onRate, details };

  // Everything that moves lives here, outside React, which only hears about a change of frame.
  const v = now.current ??= (() => {
    const s = { W: 1, H: 1, stride: 1, ratios: new Map(), index, key: items[index].key, thumb: null, hidden: null, closing: false, hand: null };
    const paint = () => s.paint();
    s.X = new Spring(0, { ms: 420, eps: 0.2, paint }); // along the frames
    s.DX = new Spring(0, { ms: 420, eps: 0.2, paint }); // pulled away from the middle
    s.DY = new Spring(0, { ms: 420, eps: 0.2, paint });
    s.O = new Spring(0, { ms: 420, paint, onRest: () => { if (s.closing) { s.show(null); props.current.onClose(); } } }); // 0 in its thumbnail, 1 open

    s.fit = (key) => {
      const ratio = s.ratios.get(key) || 1.5;
      const h = Math.max(80, s.H - s.top - s.bottom), w = Math.min(s.W - (s.W > 700 ? 96 : 24), h * ratio);
      return { w, h: w / ratio, x: (s.W - w) / 2, y: s.top + (h - w / ratio) / 2 };
    };
    s.measure = () => {
      s.W = root.current.clientWidth; s.H = root.current.clientHeight;
      s.top = top.current.offsetHeight + 4; s.bottom = bottom.current.offsetHeight + 4;
      document.documentElement.style.setProperty('--toast', `${s.bottom + 8}px`); // messages go above the stars, not over them
      const stride = s.W + 24;
      if (stride !== s.stride) { s.stride = stride; s.X.set(s.index * stride); }
    };
    // The thumbnail is hidden while its picture is up here, so there's only ever one of it.
    s.show = (el) => { if (s.hidden === el) return; if (s.hidden) s.hidden.style.visibility = ''; s.hidden = el; if (el) el.style.visibility = 'hidden'; };
    s.home = (scroll) => {
      const img = props.current.thumbOf(s.index);
      if (img && scroll) { const r = img.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) img.scrollIntoView({ block: 'center' }); }
      s.thumb = img ? pictureIn(img) : null;
      s.show(img ? img.closest('button') || img : null);
    };
    s.paint = () => {
      if (!root.current) return;
      const o = clamp(s.O.x, 0, 1), pull = Math.min(1, Math.abs(s.DY.x) / 360), small = 1 - pull * 0.3;
      bg.current.style.opacity = o * (1 - pull * 0.75);
      top.current.style.opacity = bottom.current.style.opacity = clamp(o * 2 - 1, 0, 1) * (1 - Math.min(1, pull * 3));
      props.current.items.forEach((it, i) => {
        const el = slides.current.get(it.key);
        if (!el) return;
        const mine = i === s.index, off = i * s.stride - s.X.x, f = s.fit(it.key);
        if (Math.abs(off) >= s.stride || (!mine && s.closing)) { el.style.visibility = 'hidden'; return; }
        let { x, y } = f, k = 1, alpha = 1;
        x += off;
        if (mine) {
          x += s.DX.x + (f.w * (1 - small)) / 2; y += s.DY.x + (f.h * (1 - small)) / 2; k = small;
          if (o < 1) {
            if (s.thumb) { x = mix(s.thumb.x, x, o); y = mix(s.thumb.y, y, o); k = mix(s.thumb.w / f.w, k, o); }
            else { alpha = o; }
          }
        } else alpha = o * (1 - pull);
        Object.assign(el.style, { visibility: 'visible', width: `${f.w}px`, height: `${f.h}px`, opacity: alpha, zIndex: mine ? 1 : 0, transform: `translate3d(${x}px, ${y}px, 0) scale(${k})` });
      });
    };
    s.turn = (to, speed) => {
      const i = clamp(to, 0, props.current.items.length - 1);
      if (i !== s.index) { s.index = i; s.key = props.current.items[i].key; s.home(false); props.current.onIndex(i); }
      s.X.go(i * s.stride, speed);
    };
    s.hold = (closing) => { s.closing = closing; root.current.classList.toggle('closing', closing); top.current.inert = bottom.current.inert = closing; };
    s.open = () => { s.hold(false); s.O.go(1); };
    s.close = () => {
      if (s.closing) return;
      setDetails(false); s.hold(true); props.current.onLeave?.(s.index); s.home(true);
      s.X.go(s.index * s.stride); s.DX.go(0); s.DY.go(0); s.O.go(0);
    };
    return s;
  })();

  useLayoutEffect(() => {
    v.measure(); v.home(false); v.open();
    const o = new ResizeObserver(() => { v.measure(); v.home(false); v.paint(); });
    o.observe(root.current); o.observe(bottom.current);
    return () => { o.disconnect(); v.show(null); document.documentElement.style.removeProperty('--toast'); [v.X, v.DX, v.DY, v.O].forEach((s) => s.stop()); };
  }, [v]);

  // Another frame was asked for from outside, or a filter took this one away.
  useLayoutEffect(() => {
    if (v.index !== index || v.key !== items[index].key) {
      const again = v.closing;
      v.index = index; v.key = items[index].key;
      v.X.set(index * v.stride); v.home(false);
      if (again) { v.O.set(0); v.DX.set(0); v.DY.set(0); v.open(); }
    }
    v.paint();
  });

  useEffect(() => { const t = setTimeout(() => setNear(index), 150); return () => clearTimeout(t); }, [index]);

  useEffect(() => {
    const k = (e) => {
      if (dialogOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (/INPUT|SELECT|TEXTAREA/.test(el?.tagName)) return;
      const press = e.key === ' ' || e.key === 'Enter';
      if (press && root.current.contains(el) && el.matches('button:focus-visible, a:focus-visible')) return; // that button's own press
      const change = !v.closing && props.current.onRate && ratingKey(e);
      if (change) props.current.onRate(change);
      else if (press && v.closing) v.open();
      else if (v.closing) return;
      else if (e.key === 'ArrowRight') v.turn(v.index + 1);
      else if (e.key === 'ArrowLeft') v.turn(v.index - 1);
      else if (e.key === 'Escape' && props.current.details) setDetails(false);
      else if (press || e.key === 'Escape') v.close();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', k);

    // Two fingers on a trackpad: one swipe, one frame. The run-on the trackpad adds after the fingers lift is ignored.
    let sum = 0, at = 0, before = 0, turned = false, settle;
    const wheel = (e) => {
      if (e.ctrlKey || e.target.closest('.viewer-details')) return;
      e.preventDefault();
      if (v.closing || v.hand || Math.abs(e.deltaY) > Math.abs(e.deltaX)) return;
      const d = e.deltaX * (e.deltaMode ? 16 : 1), t = performance.now();
      if (t - at > 140 || (turned && Math.abs(d) > Math.abs(before) * 1.8 + 12)) { turned = false; sum = 0; }
      at = t; before = d;
      if (turned) return;
      sum += d;
      v.X.set(rubber(v.X.x + d, (props.current.items.length - 1) * v.stride, v.W));
      clearTimeout(settle);
      if (Math.abs(sum) > Math.min(110, v.stride * 0.16)) { turned = true; v.turn(v.index + Math.sign(sum), clamp(d * 30, -3000, 3000)); }
      else settle = setTimeout(() => v.turn(v.index), 100);
    };
    const el = root.current;
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { window.removeEventListener('keydown', k); el.removeEventListener('wheel', wheel); clearTimeout(settle); };
  }, [v]);

  // A finger or the mouse: the picture follows it exactly, can be caught while moving, and keeps its speed when let go.
  const down = (e) => {
    if (e.button || v.hand) return;
    if (v.closing) v.open();
    const last = props.current.items.length - 1, gap = v.X.to - v.X.x;
    v.hand = {
      id: e.pointerId, x: e.clientX, y: e.clientY, X: v.X.x, DX: v.DX.x, DY: v.DY.x, moved: false, on: !!e.target.closest('.slide'),
      index: v.index, base: clamp(Math.round(v.X.x / v.stride), 0, last), going: Math.abs(gap) > v.stride * 0.05 ? Math.sign(gap) : 0,
      axis: Math.abs(gap) > 4 ? 'x' : Math.abs(v.DY.x) > 4 ? 'y' : '', path: [[e.timeStamp, e.clientX, e.clientY]],
    };
    [v.X, v.DX, v.DY].forEach((s) => s.stop());
    stage.current.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    const h = v.hand;
    if (h?.id !== e.pointerId) return;
    const dx = e.clientX - h.x, dy = e.clientY - h.y;
    if (Math.hypot(dx, dy) > 5) { h.moved = true; h.axis ||= Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'; }
    h.path.push([e.timeStamp, e.clientX, e.clientY]);
    while (h.path.length > 2 && e.timeStamp - h.path[0][0] > 90) h.path.shift();
    if (h.axis === 'x') v.X.set(rubber(h.X - dx, (props.current.items.length - 1) * v.stride, v.W));
    else if (h.axis === 'y') { v.DX.set(h.DX + dx); v.DY.set(h.DY + dy); }
  };
  const up = (e) => {
    const h = v.hand;
    if (h?.id !== e.pointerId) return;
    v.hand = null;
    const [t, x, y] = h.path[0], ms = Math.max(8, e.timeStamp - t);
    const held = e.type === 'pointercancel' || e.timeStamp - h.path.at(-1)[0] > 80; // stopped before letting go
    const vx = held ? 0 : ((e.clientX - x) / ms) * 1000, vy = held ? 0 : ((e.clientY - y) / ms) * 1000;
    if (h.axis === 'y' && e.type !== 'pointercancel' && Math.abs(v.DY.x + vy * 0.2) > 120) {
      v.DX.v = vx; v.DY.v = vy; v.close();
      return;
    }
    v.DX.go(0, h.axis === 'y' ? vx : 0); v.DY.go(0, h.axis === 'y' ? vy : 0);
    if (h.axis === 'x') v.turn(landing({ x: v.X.x, v: -vx, stride: v.stride, base: h.base, index: h.index, going: h.going, count: props.current.items.length }), -vx);
    else { v.X.go(v.index * v.stride); if (!h.on && !h.moved) v.close(); }
  };

  const [panel, panelRef] = usePresence(details && children ? children : null, grow, 300);
  const seen = (key) => (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (w && !(Math.abs(v.ratios.get(key) - w / h) < .02)) { v.ratios.set(key, w / h); v.paint(); }
  };
  const shown = items.map((it, i) => [it, i]).filter(([, i]) => Math.abs(i - index) <= 2);
  for (const [it, i] of shown) { // the shape is known at once when its thumbnail is already on the page
    const img = v.ratios.has(it.key) ? null : thumbOf(i);
    if (img?.naturalWidth) v.ratios.set(it.key, img.naturalWidth / img.naturalHeight);
  }
  // After a click the button lets go of the keyboard, or Space would press it again when it should close the viewer.
  const release = (e) => { if (e.detail && root.current.contains(document.activeElement)) document.activeElement.blur(); };
  return createPortal(
    <div className="viewer" ref={root} role="dialog" aria-label={title} onClick={release}>
      <div className="viewer-bg" ref={bg} />
      <div className="viewer-stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {shown.map(([it, i]) => (
          <div key={it.key} className="slide" aria-hidden={i !== index} ref={(el) => { if (el) slides.current.set(it.key, el); else slides.current.delete(it.key); }}>
            <img src={it.thumb} alt="" draggable={false} onLoad={seen(it.key)} />
            {(i === index || Math.abs(i - near) <= 1) && <MarkedImage src={it.src} alt={it.alt} draggable={false} marks={it.marks} />}
          </div>
        ))}
      </div>
      <div className="viewer-top" ref={top}>
        <strong>{title}</strong><span className="muted num">{index + 1} of {items.length}</span>
        <div className="row">
          {onEdit && <button type="button" onClick={onEdit}>Edit</button>}
          {children && <button type="button" aria-expanded={details} onClick={() => setDetails(!details)}>Details</button>}
          <button type="button" className="icon-btn" onClick={v.close} aria-label="Close"><Icon name="x" /></button>
        </div>
      </div>
      {panel && <div className="viewer-details" ref={panelRef}>{details ? children : panel}</div>}
      <div className="viewer-bottom" ref={bottom}>
        {error && <div className="error" role="alert">{error.message || String(error)}</div>}
        <div className="viewer-cap">{caption}</div>
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => v.turn(v.index - 1)} aria-label="Previous frame"><Icon name="left" /></button>
        {onRate && <><Stars value={rating} onChange={(r) => onRate({ rating: r })} /><FlagButtons value={flag} onChange={(f) => onRate({ flag: f })} /></>}
        <button type="button" className="icon-btn" disabled={index === items.length - 1} onClick={() => v.turn(v.index + 1)} aria-label="Next frame"><Icon name="right" /></button>
      </div>
    </div>, document.body);
}
