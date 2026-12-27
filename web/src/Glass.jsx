import { useEffect, useRef } from 'react';

const SIZE = 230, POWER = 2.6;

/** A light table. With `on`, a loupe follows the mouse over it. large(id) is a sharper copy of the picture with that data-scan. */
export default function Glass({ on, large, children }) {
  const bed = useRef(null), glass = useRef(null), copy = useRef(null);
  useEffect(() => {
    if (!on) return undefined;
    const table = bed.current, lens = glass.current;
    let under = null; // the frame it's over
    // What's under the glass is a second, bigger copy of the sheet, made again each time the mouse comes back.
    const lay = () => {
      const sheet = table.firstElementChild.cloneNode(true);
      sheet.querySelectorAll('[data-scan]').forEach((b) => { b.dataset.under = b.dataset.scan; b.removeAttribute('data-scan'); });
      sheet.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; });
      sheet.style.width = `${table.firstElementChild.offsetWidth}px`;
      copy.current.replaceChildren(sheet);
      under = null;
    };
    const hide = () => { lens.style.visibility = 'hidden'; table.classList.remove('looking'); };
    const move = (e) => {
      if (e.pointerType !== 'mouse') { hide(); return; }
      if (!table.classList.contains('looking')) { lay(); lens.style.visibility = 'visible'; table.classList.add('looking'); }
      const r = table.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, sheet = table.firstElementChild;
      lens.style.transform = `translate(${x - SIZE / 2}px, ${y - SIZE / 2}px)`;
      copy.current.style.transform = `translate(${SIZE / 2 - (x - sheet.offsetLeft) * POWER}px, ${SIZE / 2 - (y - sheet.offsetTop) * POWER}px) scale(${POWER})`;
      const id = e.target.closest?.('[data-scan]')?.dataset.scan;
      if (id && id !== under) {
        under = id;
        const sharp = new Image();
        sharp.src = large(id);
        sharp.decode().then(() => { const img = copy.current?.querySelector(`[data-under="${id}"] img`); if (img) img.src = sharp.src; }, () => {});
      }
    };
    table.addEventListener('pointermove', move);
    table.addEventListener('pointerleave', hide);
    return () => { table.removeEventListener('pointermove', move); table.removeEventListener('pointerleave', hide); hide(); copy.current?.replaceChildren(); };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="bed" ref={bed}>
      {children}
      <div className="glass" ref={glass} style={{ width: SIZE, height: SIZE }} aria-hidden="true" inert><div ref={copy} /></div>
    </div>
  );
}
