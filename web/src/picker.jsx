import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { post } from './api.js';
import Canister from './canister.jsx';
import { useFormats } from './formats.js';
import { formatLabel, TYPE_LABEL, PROCESSES, splitCameraName } from './format.js';

const DEFAULT_PROCESS = { bw: 'BW', colour_neg: 'C-41', slide: 'E-6' };
const KINDS = {
  stocks: { what: 'film', label: (s) => `${s.manufacturer} ${s.name}`, sub: (s) => `ISO ${s.box_iso} · ${TYPE_LABEL[s.type]}` },
  cameras: { what: 'camera', label: (c) => c.name, sub: (c) => [formatLabel(c.format), c.serial, c.archived && 'archived'].filter(Boolean).join(' · ') },
  lenses: { what: 'lens', label: (l) => l.name, sub: (l) => [l.serial, l.archived && 'archived'].filter(Boolean).join(' · ') },
};

// "tmax 400" finds "T-Max 400"
const squash = (s) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
export const matches = (label, query) => query.split(/\s+/).map(squash).filter(Boolean).every((w) => squash(label).includes(w));
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The name, with the serial number when you have two of the same. */
const withSerial = (x, nameOf, all) => (x.serial && all.some((o) => o.id !== x.id && same(nameOf(o), nameOf(x))) ? `${nameOf(x)} (${x.serial})` : nameOf(x));

/** "Kodak Gold 200" → make, name and ISO, using the makes already in the list. */
export function parseFilm(text, stocks) {
  const t = text.trim().replace(/\s+/g, ' ');
  const makes = [...new Set(stocks.map((s) => s.manufacturer))].sort((a, b) => b.length - a.length);
  const known = makes.find((m) => t.toLowerCase().startsWith(`${m.toLowerCase()} `));
  const cut = known ? known.length : t.indexOf(' ');
  const iso = t.match(/\d+/g)?.map(Number).filter((n) => n >= 3 && n <= 6400).at(-1);
  return { manufacturer: known || (cut > 0 ? t.slice(0, cut) : ''), name: cut > 0 ? t.slice(cut + 1) : t, box_iso: iso ? String(iso) : '', type: 'colour_neg', process: 'C-41' };
}

/** "Nikkor 50mm f/1.8" → focal length and widest aperture. A zoom has no single focal length. */
export function parseLens(text) {
  const name = text.trim();
  const zoom = /\d\s*[-–]\s*\d+(\.\d+)?\s*mm/i.test(name);
  const focal = name.match(/(\d+(?:\.\d+)?)\s*mm/i)?.[1];
  const aperture = name.match(/(?:\bf\s*\/?\s*|1:)(\d+(?:\.\d+)?)/i)?.[1];
  return { name, focal_mm: focal && !zoom ? Number(focal) : null, max_aperture: aperture ? Number(aperture) : null };
}

/** Keep an open list inside the dialog, side panel or window it's in. */
export function useFit(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = el.style.maxWidth = '';
    let clip = el.parentElement;
    while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement;
    const { left, width } = (clip || document.documentElement).getBoundingClientRect();
    const right = left + (clip || document.documentElement).clientWidth;
    el.style.maxWidth = `${Math.min(380, width - 24)}px`;
    const box = el.getBoundingClientRect();
    const over = box.right - (right - 8);
    if (over > 0) el.style.left = `${-Math.max(0, Math.min(over, box.left - left - 8))}px`;
  });
}

/**
 * Pick a film, camera or lens by typing, or add one that isn't in the list.
 *  - value: id, '' for none, null for "several different ones"
 *  - format: only for cameras. A new camera gets this format; with fixedFormat it isn't asked.
 *  - disabled(row): a reason the row can't be picked, or nothing
 */
export default function GearPicker({ kind, label, list, value, onChange, onAdded, required, empty = '—', format, fixedFormat, disabled, wide }) {
  const { what, label: nameOf, sub } = KINDS[kind];
  const id = useId();
  const formats = useFormats();
  const box = useRef(null), input = useRef(null), popup = useRef(null);
  const [extra, setExtra] = useState([]); // added here, until the parent reloads its list
  const [text, setText] = useState(null); // null = not typing, show the chosen one
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [adding, setAdding] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(onChange);
  latest.current = onChange; // adding takes a moment, and the form may have changed by then

  useFit(popup);

  const all = [...list, ...extra.filter((x) => !list.some((l) => l.id === x.id))];
  const chosen = value === '' || value == null ? null : all.find((x) => String(x.id) === String(value));
  const typed = text?.trim() || '';
  // Archived gear shows only when you type its name, for filing old rolls.
  const found = typed ? all.filter((x) => matches(nameOf(x), typed) || (x.serial && matches(x.serial, typed))) : all.filter((x) => !x.archived || x === chosen);
  const used = typed ? [] : found.filter((x) => x.rolls);
  const rest = typed ? found : found.filter((x) => !x.rolls);
  const exact = typed && all.find((x) => same(nameOf(x), typed));
  const options = [
    ...(!required && !typed ? [{ none: true }] : []),
    ...used.map((row, i) => ({ row, head: i === 0 && rest.length ? 'Films you use' : null })),
    ...rest.map((row, i) => ({ row, head: i === 0 && used.length ? 'All films' : null })),
    ...(typed && !exact ? [{ add: true }] : []),
  ];
  const unresolved = !!typed && !open;

  useEffect(() => { input.current?.setCustomValidity(typed ? `Pick a ${what} from the list, or add this one.` : ''); }, [typed, what]);
  useEffect(() => { popup.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  const show = () => { if (open) return; setOpen(true); setActive(typed ? 0 : options.findIndex((o) => o.row && o.row.id === chosen?.id)); };
  const settle = () => { setText(null); setOpen(false); setAdding(null); setError(null); };
  const choose = (o) => {
    if (o.add) return startAdding();
    if (o.row && disabled?.(o.row)) return undefined;
    settle();
    return onChange(o.none ? '' : o.row.id, o.row);
  };
  const create = async (body) => {
    setBusy(true); setError(null);
    try {
      const row = await post(`/api/${kind}`, body);
      setExtra((x) => [...x, row]);
      onAdded?.(row);
      settle();
      latest.current(row.id, row);
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const createCamera = (f) => create({ name: typed, format: f, ...splitCameraName(typed) });
  const startAdding = () => {
    setOpen(false); setError(null);
    if (kind === 'lenses') return create(parseLens(typed));
    if (kind === 'cameras' && fixedFormat) return createCamera(format);
    return setAdding(kind === 'stocks' ? parseFilm(typed, all) : { format: format || '35mm' });
  };
  const finishAdding = () => {
    if (kind === 'cameras') return createCamera(adding.format);
    const iso = Number(adding.box_iso);
    if (!adding.manufacturer.trim() || !adding.name.trim() || !(iso > 0)) return setError(new Error('Make, name and ISO are needed.'));
    return create({ ...adding, manufacturer: adding.manufacturer.trim(), name: adding.name.trim(), box_iso: iso });
  };

  const leave = (e) => {
    if (box.current.contains(e.relatedTarget)) return;
    setOpen(false);
    if (text === null || adding) return;
    if (!typed) { setText(null); if (!required && text === '' && chosen) onChange(''); } else if (exact && !disabled?.(exact) && all.filter((x) => same(nameOf(x), typed)).length === 1) choose({ row: exact }); // two of the same: they have to pick
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return show();
      const n = options.length;
      return n && setActive((a) => (a < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n));
    }
    if (e.key === 'Enter' && (open || typed)) {
      e.preventDefault(); // not the form around it
      if (options[active]) return choose(options[active]);
      if (exact) return choose({ row: exact });
      return typed && startAdding();
    }
    if (e.key === 'Escape' && (open || text !== null)) { e.stopPropagation(); settle(); }
    return undefined;
  };
  const set = (o) => setAdding((a) => ({ ...a, ...o }));

  return (
    <div className={`picker${wide ? ' wide' : ''}`} ref={box} onBlur={leave}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="picker-box">
        <input id={id} ref={input} aria-label={label ? undefined : what[0].toUpperCase() + what.slice(1)} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck="false"
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          value={text ?? (chosen ? withSerial(chosen, nameOf, all) : '')} required={required}
          placeholder={value === null ? 'Mixed' : required ? `Choose or type a ${what}…` : empty}
          onFocus={(e) => { e.target.select(); }} onClick={show} onKeyDown={onKey}
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(e.target.value.trim() ? 0 : -1); setAdding(null); setError(null); }} />
        {open && (
          <div className="picker-list" role="listbox" id={`${id}-list`} aria-label={typeof label === 'string' ? label : what} ref={popup} onMouseDown={(e) => e.preventDefault()}>
            {options.map((o, i) => (
              <div key={o.row?.id ?? (o.add ? 'add' : 'none')}>
                {o.head && <div className="picker-head">{o.head}</div>}
                <div role="option" id={`${id}-${i}`} aria-selected={i === active} aria-disabled={!!(o.row && disabled?.(o.row))} className={`picker-option${o.add ? ' add' : ''}`}
                  onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(o)}>
                  {o.none ? <span className="muted">{empty}</span> : o.add ? <span>+ Add “{typed}”</span>
                    : <><span className={kind === 'stocks' ? 'film-name' : ''}>{kind === 'stocks' && <Canister film={o.row} size={34} />}{nameOf(o.row)}</span><span className="muted small">{disabled?.(o.row) || sub(o.row)}</span></>}
                </div>
              </div>
            ))}
            {!typed && <div className="picker-head">Not here? Type its name to add it.</div>}
          </div>
        )}
      </div>
      {adding && (
        <div className="picker-add" onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); finishAdding(); }
          if (e.key === 'Escape') { e.stopPropagation(); settle(); }
        }}>
          {kind === 'stocks' ? (
            <>
              <label>Make<input autoFocus={!adding.manufacturer} value={adding.manufacturer} onChange={(e) => set({ manufacturer: e.target.value })} /></label>
              <label>Name<input value={adding.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label>ISO<input type="number" autoFocus={!!adding.manufacturer} value={adding.box_iso} onChange={(e) => set({ box_iso: e.target.value })} /></label>
              <label>Type<select value={adding.type} onChange={(e) => set({ type: e.target.value, process: DEFAULT_PROCESS[e.target.value] })}>
                {Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Process<select value={adding.process} onChange={(e) => set({ process: e.target.value })}>
                {PROCESSES.map((p) => <option key={p}>{p}</option>)}</select></label>
            </>
          ) : (
            <label>Format<select autoFocus value={adding.format} onChange={(e) => set({ format: e.target.value })}>
              {formats.map(([f, l]) => <option key={f} value={f}>{l}</option>)}</select></label>
          )}
          <div className="row picker-actions">
            <button type="button" className="primary" disabled={busy} onClick={finishAdding}>Add {what}</button>
            <button type="button" className="ghost" onClick={settle}>Cancel</button>
          </div>
        </div>
      )}
      {unresolved && !adding && !busy && (
        <div className="small picker-note">“{typed}” isn't in your list. <button type="button" className="linkish" onClick={startAdding}>Add it</button></div>
      )}
      {error && <div className="small picker-note bad">{error.message}</div>}
    </div>
  );
}
