// Domain rules that don't touch the DB.

export const STATUSES = ['in_stock', 'loaded', 'exposed', 'at_lab', 'developed', 'scanned'];

// Date column set when a roll enters each status.
export const STATUS_DATE_FIELD = {
  loaded: 'loaded_on',
  exposed: 'finished_on',
  at_lab: 'sent_on',
  developed: 'returned_on',
  scanned: 'scanned_on',
};

export function nextStatuses(status) {
  switch (status) {
    case 'in_stock': return ['loaded'];
    case 'loaded': return ['exposed'];
    case 'exposed': return ['at_lab', 'developed']; // developed directly = home dev
    case 'at_lab': return ['developed'];
    case 'developed': return ['scanned'];
    default: return [];
  }
}

// Full and third stops, standard ISO marks.
const ISO_SCALE = [6, 8, 10, 12, 16, 20, 25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400,
  500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400];

export function nearestIso(v) {
  return ISO_SCALE.reduce((best, s) => (Math.abs(Math.log2(s / v)) < Math.abs(Math.log2(best / v)) ? s : best));
}

/**
 * Rule of thumb for expired film: overexpose ~1 stop per decade past expiry.
 * Depends heavily on storage; this is only a starting suggestion.
 */
export function expiredSuggestion(expiresOn, boxIso, now = new Date()) {
  if (!expiresOn) return null;
  const exp = new Date(expiresOn + (expiresOn.length === 10 ? 'T00:00:00Z' : ''));
  if (Number.isNaN(exp.getTime()) || exp >= now) return null;
  const yearsPast = (now - exp) / (365.25 * 24 * 3600 * 1000);
  // Round to a third of a stop, at least 1/3 stop once expired.
  const stops = Math.max(1 / 3, Math.round((yearsPast / 10) * 3) / 3);
  return {
    years_past: Math.round(yearsPast * 10) / 10,
    stops: Math.round(stops * 100) / 100,
    suggested_iso: nearestIso(boxIso / 2 ** stops),
  };
}

export function expiryState(expiresOn, now = new Date()) {
  if (!expiresOn) return null;
  const exp = new Date(expiresOn + 'T00:00:00Z');
  if (exp < now) return 'expired';
  const soon = new Date(now); soon.setMonth(soon.getMonth() + 6);
  return exp <= soon ? 'expiring' : 'ok';
}

/** Next roll code for the year: YYYY-NNN, sequential per year. */
export function nextRollCode(db, year) {
  const last = db.prepare("SELECT code FROM film_roll WHERE code LIKE ? ORDER BY code DESC LIMIT 1").pluck().get(`${year}-%`);
  const n = last ? parseInt(last.slice(5), 10) + 1 : 1;
  return `${year}-${String(n).padStart(3, '0')}`;
}

/** Parse a shutter string ('1/125', '2', '0.5', '2"', 'B') to seconds, or null. */
export function shutterSeconds(s) {
  if (s == null) return null;
  const t = String(s).trim().replace(/[″"s]$/i, '');
  if (!t || /^b(ulb)?$/i.test(t) || /^t$/i.test(t)) return null;
  const frac = t.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const nowLocal = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
export const today = () => nowLocal().slice(0, 10);
