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
