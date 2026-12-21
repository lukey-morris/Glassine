import { useEffect, useState } from 'react';

function parse() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [p, qs] = h.split('?');
  return { path: p, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

export function useRoute() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (to) => { location.hash = to; };

/** The page Glassine opens on, and where its logo goes. Chosen in Settings. */
export const START_PAGES = [['/', 'Cameras'], ['/inventory', 'Inventory'], ['/rolls', 'Rolls'], ['/library', 'Library'], ['/map', 'Map'], ['/stats', 'Stats']];
export function startPage() {
  const saved = localStorage.getItem('startPage');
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
