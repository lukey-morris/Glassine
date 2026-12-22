import { useEffect, useId, useRef, useState } from 'react';
import { get } from './api.js';
import { useFit } from './picker.jsx';

/**
 * A place name with map-style suggestions. Any text is fine; choosing a suggestion also gives its point.
 * onChange(text, place): place is { label, lat, lng } when one was chosen, else null.
 * guess: say where text typed without choosing a suggestion will go on the map. start: open the list straight away and offer only places with a point.
 */
export default function PlaceInput({ label, value, onChange, placeholder = 'Search for a place', wide, guess, start = false }) {
  const id = useId();
  const [open, setOpen] = useState(start);
  const [near, setNear] = useState([]); // built-in and earlier places, as you type
  const [far, setFar] = useState(null); // whole-map results: { q, list } once asked for
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [active, setActive] = useState(-1);
  const [spot, setSpot] = useState(null); // { q, place } for guess
  const popup = useRef(null);
  const asked = useRef(0);
  useFit(popup);
  const q = (value || '').trim();

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const t = setTimeout(() => get(`/api/places?q=${encodeURIComponent(q)}`).then((r) => live && setNear(r), () => live && setNear([])), 80);
    return () => { live = false; clearTimeout(t); };
  }, [q, open]);
  useEffect(() => {
    if (!guess || open || !q) return undefined;
    let live = true;
    get(`/api/places/guess?q=${encodeURIComponent(q)}`, { cache: false }).then((r) => live && setSpot({ q, place: r.place }), () => {});
    return () => { live = false; };
  }, [guess, open, q]);
  useEffect(() => { popup.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const shown = (far?.q === q ? far.list : near).filter((p) => !start || p.lat != null);
  const canSearch = q.length > 1 && far?.q !== q;
  const count = shown.length + (canSearch ? 1 : 0);
  const close = () => { asked.current++; setOpen(false); setActive(-1); setBusy(false); setError(null); };
  const choose = (p) => { onChange(p.label, p.lat != null ? p : null); close(); };
  const searchMap = async () => {
    const mine = ++asked.current;
    setBusy(true); setError(null); setActive(-1);
    try {
      const list = await get(`/api/places/map?q=${encodeURIComponent(q)}`, { cache: false });
      if (mine === asked.current) setFar({ q, list });
    } catch (e) { if (mine === asked.current) setError(e.message); }
    if (mine === asked.current) setBusy(false);
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (count) setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % count : (a <= 0 ? count : a) - 1));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault(); // not the form around it
      if (shown[active]) choose(shown[active]);
      else if (canSearch) { if (!busy) searchMap(); } else close();
    } else if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
  };

  return (
    <div className={`picker${wide ? ' wide' : ''}`} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="picker-box">
        <input id={id} role="combobox" aria-label={label ? undefined : 'Location'} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" autoFocus={start}
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          value={value ?? ''} placeholder={placeholder} onClick={() => setOpen(true)} onKeyDown={onKey}
          onChange={(e) => { asked.current++; setBusy(false); setError(null); setActive(-1); setOpen(true); onChange(e.target.value, null); }} />
        {open && (count > 0 || error || far?.q === q) && (
          <div className="picker-list" role="listbox" id={`${id}-list`} aria-label="Places" ref={popup} onMouseDown={(e) => e.preventDefault()}>
            {shown.map((p, i) => {
              const [name, ...rest] = p.label.split(', ');
              return (
                <div key={`${p.label}${p.lat}`} role="option" id={`${id}-${i}`} aria-selected={i === active} className="picker-option place"
                  onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(p)}>
                  <span>{name}{rest.length > 0 && <span className="muted small place-rest">{rest.join(', ')}</span>}</span>
                  {p.used && <span className="muted small">Used before</span>}
                </div>
              );
            })}
            {far?.q === q && !far.list.length && <div className="picker-head">Nothing found. You can keep “{q}” as it is.</div>}
            {canSearch && (
              <div role="option" id={`${id}-${shown.length}`} aria-selected={active === shown.length} className="picker-option add"
                onMouseMove={() => active !== shown.length && setActive(shown.length)} onClick={() => !busy && searchMap()}>
                <span>{busy ? 'Searching the map…' : `Search the whole map for “${q}”`}</span><span className="muted small">↵</span>
              </div>
            )}
            {error && <div className="picker-note bad small" role="alert">{error}</div>}
            <div className="picker-head">Places: GeoNames, © OpenStreetMap contributors</div>
          </div>
        )}
      </div>
      {guess && !open && q && spot?.q === q && <div className="muted small" style={{ marginTop: 4 }}>{guess === 'chosen' || spot.place ? `On the map${spot.place && spot.place.label !== q && guess !== 'chosen' ? ` at ${spot.place.label}` : ''}` : "Not found on the map. Choose a suggestion to place it."}</div>}
    </div>
  );
}
