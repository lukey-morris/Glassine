import { useCallback, useEffect, useState } from 'react';
import { STATUS_LABEL } from './format.js';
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
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

export function Loading({ state, children }) {
  if (state.error) return <ErrorBox error={state.error} />;
  if (!state.data) return <p className="muted">Loading…</p>;
  return children(state.data);
}

export const ErrorBox = ({ error }) => (error ? <div className="error">{error.message || String(error)}</div> : null);

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="row spread" style={{ marginBottom: '.75rem' }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ExpiryBadge({ state, date }) {
  if (state === 'expired') return <span className="badge red" title={date}>Expired {date?.slice(0, 7)}</span>;
  if (state === 'expiring') return <span className="badge amber" title={date}>Expires {date?.slice(0, 7)}</span>;
  return date ? <span className="badge" title="Expiry">{date.slice(0, 7)}</span> : null;
}

export const StatusBadge = ({ status }) => <span className={`badge status-${status}`}>{STATUS_LABEL[status] || status}</span>;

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
          {f.hint && <span className="small" style={{ display: 'block', marginTop: '.25rem' }}>{f.hint}</span>}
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
