import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { STATUS_LABEL, month, day, date } from './format.js';
import Icon from './icons.jsx';
import { grow, useDialogMotion, usePresence } from './motion.js';
import PlaceInput from './PlaceInput.jsx';
import GearPicker from './picker.jsx';

export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try { setState({ data: await fn(), error: null, loading: false }); }
    catch (e) { setState({ data: null, error: e, loading: false }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
    window.addEventListener('rolls-changed', load); // an Undo can be pressed after leaving the page it came from
    return () => window.removeEventListener('rolls-changed', load);
  }, [load]);
  return { ...state, reload: load, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

export function Loading({ state, children }) {
  if (state.error) return <div className="stack"><ErrorBox error={state.error} /><button onClick={state.reload}>Try again</button></div>;
  if (!state.data) return <Skeleton />;
  return children(state.data);
}

/** [ref, width] of an element, kept up to date as it's resized. */
export function useWidth() {
  const [el, ref] = useState(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return undefined;
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, [el]);
  return [ref, width];
}

/** Grey rows shaped like a list, while it loads. */
export const Skeleton = () => (
  <div className="skeleton" role="status" aria-label="Loading">{[45, 35, 55].map((w) => <div key={w}><i /><i style={{ width: `${w}%` }} /></div>)}</div>
);

/** Nothing here yet: an icon, one sentence, and a way to add the first thing. */
export const Empty = ({ icon = 'film', children, action }) => <div className="empty"><Icon name={icon} size={28} /><p>{children}</p>{action}</div>;

export const PageHead = ({ title, sub, art, children }) => (
  <header className="page-head">{art}<div className="page-title"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="row">{children}</div>}</header>
);

/** Actions behind a "…" button. Children are buttons or links. */
export function Menu({ label, children }) {
  const [open, setOpen] = useState(false);
  const [shown, ref] = usePresence(open, grow);
  return (
    <div className="menu" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="icon-btn" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /></button>
      {shown && <div className="menu-list" ref={ref} onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

export const ErrorBox = ({ error }) => (error ? <div className="error" role="alert">{error.message || String(error)}</div> : null);

export function Modal({ title, onClose, wide, children }) {
  const back = useDialogMotion(title);
  useEffect(() => {
    // Only the dialog on top closes when one was opened from another.
    const k = (e) => e.key === 'Escape' && [...document.querySelectorAll('.modal-back:not(.leaving)')].at(-1) === back.current && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]); // eslint-disable-line react-hooks/exhaustive-deps
  // On the body, so a dialog opened from a table row or card isn't styled or clipped by it.
  return createPortal(
    <div className="modal-back" ref={back} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="row spread" style={{ marginBottom: 12, flexWrap: 'nowrap' }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        {children}
      </div>
    </div>, document.body);
}

export function ExpiryBadge({ state, date }) {
  if (state === 'expired') return <span className="badge red" title={day(date)}>Expired {month(date)}</span>;
  if (state === 'expiring') return <span className="badge amber" title={day(date)}>Expires {month(date)}</span>;
  return date ? <span className="badge" title={`Expires ${day(date)}`}>{month(date)}</span> : null;
}

export const StatusBadge = ({ status }) => <span className={`status status-${status}`}>{STATUS_LABEL[status] || status}</span>;

/** A date with an optional time, as 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM'. A browser's own date-and-time box shows nothing for a day without a time. */
export function DateTime({ label, value, onChange, required }) {
  const d = date(value), t = String(value ?? '').slice(11, 19);
  return (
    <div className="datetime" role="group" aria-label={label}>
      {label}
      <div>
        <input type="date" aria-label={`${label}, date`} value={d} required={required} onChange={(e) => onChange(e.target.value && e.target.value + (t && `T${t}`))} />
        <input type="time" aria-label={`${label}, time`} step={t.length > 5 ? 1 : undefined} value={t} disabled={!d} onChange={(e) => onChange(d + (e.target.value && `T${e.target.value}`))} />
      </div>
    </div>
  );
}

/** Simple form driven by field specs: { k, label, type?, options?, wide?, step?, gear? }. gear: props for a film, camera or lens picker. place: a place search; (place, value) => other fields to set. */
export function Fields({ fields, value, onChange }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  // A required select with no "—" option shows its first option, so make that the
  // actual value too (otherwise saving says the field is missing).
  const missing = fields.filter((f) => f.options?.length && f.required && (value[f.k] == null || value[f.k] === ''));
  useEffect(() => {
    if (!missing.length) return;
    const next = { ...value };
    for (const f of missing) next[f.k] = String(Array.isArray(f.options[0]) ? f.options[0][0] : f.options[0]);
    onChange(next);
  }, [missing.map((f) => f.k).join(), fields.map((f) => f.options?.length ?? 0).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="form-grid">
      {fields.map((f) => (f.place ? (
        <PlaceInput key={f.k} label={f.label} wide={f.wide} value={value[f.k]} onChange={(v, p) => onChange({ ...value, [f.k]: v, ...f.place(p, value) })} />
      ) : f.gear ? (
        <GearPicker key={f.k} label={f.label} required={f.required} wide={f.wide} {...f.gear} value={value[f.k] ?? ''} onChange={(v) => set(f.k, v)} />
      ) : f.type === 'datetime-local' ? (
        <DateTime key={f.k} label={f.label} value={value[f.k]} onChange={(v) => set(f.k, v)} />
      ) : f.type === 'checkbox' ? (
        <div key={f.k} className={f.wide ? 'wide' : ''}>
          <label className="check"><input type="checkbox" checked={!!value[f.k]} onChange={(e) => set(f.k, e.target.checked ? 1 : 0)} /> {f.label}</label>
          {f.hint && <span className="muted small" style={{ display: 'block', marginTop: 4 }}>{f.hint}</span>}
        </div>
      ) : (
        <label key={f.k} className={f.wide ? 'wide' : ''}>
          {f.label}
          {f.options ? (
            <select value={value[f.k] ?? ''} onChange={(e) => set(f.k, e.target.value)} required={f.required}>
              {!f.required && <option value="">—</option>}
              {f.options.map((o) => (Array.isArray(o)
                ? <option key={o[0]} value={o[0]}>{o[1]}</option>
                : <option key={o} value={o}>{o}</option>))}
            </select>
          ) : f.type === 'textarea' ? (
            <textarea value={value[f.k] ?? ''} onChange={(e) => set(f.k, e.target.value)} />
          ) : (
            <input type={f.type || 'text'} step={f.step} value={value[f.k] ?? ''} required={f.required} placeholder={f.placeholder}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              onChange={(e) => set(f.k, e.target.value)} />
          )}
          {f.hint && <span className="small" style={{ display: 'block', marginTop: 4 }}>{f.hint}</span>}
        </label>
      )))}
    </div>
  );
}

/** Convert form strings to API values: '' → null, numeric fields → numbers. */
export function clean(value, numeric = []) {
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === '' || v === undefined || v === null) out[k] = null; // never Number(null) → 0
    else if (numeric.includes(k)) out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}
