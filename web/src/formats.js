import { useSyncExternalStore } from 'react';
import { get } from './api.js';
import { FORMATS, formatLabel } from './format.js';

// Film formats of your own, beside the built-in ones. Loaded once and shared by every form.
let own = [];
const listeners = new Set();
export const loadFormats = () => get('/api/formats').then((l) => { own = l; listeners.forEach((f) => f()); }, () => {});
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };

export const useOwnFormats = () => useSyncExternalStore(subscribe, () => own);
/** Every format as [value, label], for a select. */
export const useFormats = () => [...FORMATS, ...useOwnFormats().map((f) => f.name)].map((f) => [f, formatLabel(f)]);

const EXPOSURES = { '35mm': 36, 120: 10, sheet: 1, half_frame: 72 };
export const usualExposures = (format) => String(EXPOSURES[format] ?? own.find((f) => f.name === format)?.exposures ?? '');
