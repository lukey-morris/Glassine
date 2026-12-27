import Icon from './icons.jsx';

export const FLAGS = { 1: 'Pick', '-1': 'Reject' };

/** Stars. With onChange they're buttons: click a star to set it, click the current one to clear. */
export function Stars({ value, onChange }) {
  if (!onChange) {
    return value > 0 ? <span className="stars" role="img" aria-label={`${value} star${value > 1 ? 's' : ''}`}>{Array.from({ length: value }, (_, i) => <Icon key={i} name="star" size={12} fill="currentColor" />)}</span> : null;
  }
  return (
    <span className="stars edit" role="group" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={n <= (value || 0) ? 'on' : ''} aria-label={`${n} star${n > 1 ? 's' : ''}`} title={`${n} (press ${n})`}
          onClick={() => onChange(n === value ? 0 : n)}><Icon name="star" size={22} fill={n <= (value || 0) ? 'currentColor' : 'none'} /></button>
      ))}
    </span>
  );
}

export function FlagButtons({ value, onChange }) {
  return (
    <span className="flags" role="group" aria-label="Flag">
      <button type="button" className={value === 1 ? 'on' : ''} aria-pressed={value === 1} title="Pick (press P)" onClick={() => onChange(value === 1 ? 0 : 1)}><Icon name="flag" size={18} />Pick</button>
      <button type="button" className={value === -1 ? 'on' : ''} aria-pressed={value === -1} title="Reject (press X)" onClick={() => onChange(value === -1 ? 0 : -1)}><Icon name="x" size={18} />Reject</button>
    </span>
  );
}

/** Lightroom's keys: 0-5 stars, P pick, X reject, U unflag. Returns the change, or null. */
export function ratingKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (/^[0-5]$/.test(e.key)) return { rating: Number(e.key) };
  return { p: { flag: 1 }, x: { flag: -1 }, u: { flag: 0 } }[e.key.toLowerCase()] || null;
}

/** Red grease pencil on a picture: a ring round a pick, a cross through a reject. */
export function Pencil({ flag }) {
  if (!flag) return null;
  return (
    <svg className="pencil" viewBox="0 0 100 70" preserveAspectRatio="none" role="img" aria-label={FLAGS[flag]}>
      <path d={flag > 0 ? 'M14 5C40 1 78 2 95 6c4 14 3 42 1 58-22 4-66 4-91 1C1 48 2 20 6 7c14-4 38-4 58-2' : 'M9 9C36 28 66 47 92 62M91 8C62 27 34 46 8 63'} />
    </svg>
  );
}
