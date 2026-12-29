// Light / dark theme. Preference is 'system' (follow the OS), 'light' or 'dark'.
const KEY = 'theme';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null;
const listeners = new Set();

export const themePref = () => localStorage.getItem(KEY) || 'system';
export const resolvedTheme = (pref = themePref()) => (pref === 'system' ? (media?.matches ? 'light' : 'dark') : pref);

/** Desktop app: the native title bar, menus, window background and loading screen follow too. */
const tellDesktop = () => window.glassine?.setTheme?.(themePref(), accentPref());

export function applyTheme() {
  const pref = themePref();
  document.documentElement.dataset.theme = resolvedTheme(pref);
  document.documentElement.dataset.accent = accentPref();
  tellDesktop();
  listeners.forEach((fn) => fn(pref));
}

export function setThemePref(pref) {
  if (pref === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, pref);
  applyTheme();
}

export const ACCENTS = [
  ['yellow', 'Yellow', '#fab617'],
  ['green', 'Green', '#00a651'],
  ['red', 'Red', '#e20612'],
  ['purple', 'Purple', '#3d2f7c'],
];
export const accentPref = () => localStorage.getItem('accent') || 'yellow';
export function setAccent(a) {
  localStorage.setItem('accent', a);
  document.documentElement.dataset.accent = a;
  tellDesktop();
}

export const onThemeChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

media?.addEventListener('change', () => { if (themePref() === 'system') applyTheme(); });
