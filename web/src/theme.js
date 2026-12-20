// Light / dark theme. Preference is 'system' (follow the OS), 'light' or 'dark'.
const KEY = 'theme';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null;
const listeners = new Set();

export const themePref = () => localStorage.getItem(KEY) || 'system';
export const resolvedTheme = (pref = themePref()) => (pref === 'system' ? (media?.matches ? 'light' : 'dark') : pref);

export function applyTheme() {
  const pref = themePref();
  document.documentElement.dataset.theme = resolvedTheme(pref);
  // Desktop app: native title bar, menus and window background follow too.
  window.glassine?.setTheme?.(pref);
  listeners.forEach((fn) => fn(pref));
}

export function setThemePref(pref) {
  if (pref === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, pref);
  applyTheme();
}

export const onThemeChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

media?.addEventListener('change', () => { if (themePref() === 'system') applyTheme(); });
