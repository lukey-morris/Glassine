import { useEffect, useState } from 'react';

function parse(hash = location.hash) {
  const h = hash.replace(/^#/, '') || '/';
  const [p, qs] = h.split('?');
  return { path: p, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

/**
 * How a roll was reached from the Rolls list, so its page can lead back to the same filters, sorting and place.
 * Kept while the roll or its shot logger is open. Reached from anywhere else, there's no trail.
 */
let trail = null; // { roll, query, label, scroll }
let list = { label: '' }; // what the Rolls page last said it was showing
let back = null; // { query, scroll }: the list being returned to
export const describeList = (label) => { list = { label }; };
export const trailTo = (rollId) => (trail?.roll === String(rollId) ? trail : null);
/** Once, how far down the list was when it was left. */
export function scrollBack(query) { const b = back; back = null; return b && same(b.query, query) ? b.scroll : 0; }
const same = (a, b) => toQuery(a) === toQuery(b);
export const toQuery = (q) => new URLSearchParams(Object.entries(q).filter(([, v]) => v).sort()).toString();
function follow({ oldURL, newURL }) {
  const hashOf = (u) => { const i = u.indexOf('#'); return i < 0 ? '' : u.slice(i); };
  const from = parse(hashOf(oldURL)), to = parse(hashOf(newURL));
  const roll = (match('/rolls/:id', to.path) || match('/log/:id', to.path))?.id;
  back = null;
  if (roll && from.path === '/rolls') trail = { roll, query: from.query, label: list.label, scroll: window.scrollY };
  else if (to.path === '/rolls' && trail && same(trail.query, to.query)) { back = trail; trail = null; }
  else if (roll !== trail?.roll) trail = null;
}

export function useRoute() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = (e) => { follow(e); setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** A folder of scans, on the Rolls page. '' is the photos folder itself. */
export const folderLink = (path) => `#/rolls?view=folders&path=${encodeURIComponent(path)}`;

export const go = (to) => { location.hash = to; };

/** The page Glassine opens on, and where its logo goes. Chosen in Settings. */
export const START_PAGES = [['/', 'Cameras'], ['/inventory', 'Inventory'], ['/rolls', 'Rolls'], ['/map', 'Map'], ['/stats', 'Stats']];
export function startPage() {
  const saved = localStorage.getItem('startPage')?.replace('/library', '/rolls'); // the Library became part of Rolls in 1.6
  return START_PAGES.some(([to]) => to === saved) ? saved : '/';
}
export const setStartPage = (to) => localStorage.setItem('startPage', to);

/** Match '/rolls/:id' against a path; returns params or null. */
export function match(pattern, path) {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}
