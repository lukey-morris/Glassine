// Focus distance, exposure mode and unusual apertures: what's accepted, and how it's kept.
import { badRequest } from './util.js';

/** Exposure mode → EXIF ExposureProgram. */
export const EXPOSURE_MODES = { manual: 'Manual', program: 'Program AE', aperture: 'Aperture-priority AE', shutter: 'Shutter speed priority AE' };

const number = (s) => Number(String(s).replace(',', '.'));

/** '1.5', '1.5 m', '5 ft' or '∞' → metres as text, or 'inf'. Empty is null. */
export function parseFocus(v) {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim().toLowerCase();
  if (['inf', 'infinity', '∞'].includes(s)) return 'inf';
  const m = s.match(/^(\d+(?:[.,]\d+)?|[.,]\d+)\s*(m|cm|ft|feet|')?$/);
  const metres = m && number(m[1]) * ({ cm: 0.01, ft: 0.3048, feet: 0.3048, "'": 0.3048 }[m[2]] ?? 1);
  if (!metres || metres > 10000) throw badRequest('Enter the focus distance in metres, e.g. 1.5, or ∞');
  return String(+metres.toFixed(metres < 1 ? 3 : 2));
}

/** '2 / 2.9 / 4.5' → '2,2.9,4.5', smallest number first. Empty is null, for the standard stops. */
export function parseApertures(v) {
  if (v == null || String(v).trim() === '') return null;
  const list = String(v).split(/[\s;/]+|,(?=\s|\d)/).map((x) => x.replace(/^f/i, '')).filter(Boolean).map(Number);
  if (!list.length || list.some((n) => !(n > 0 && n <= 1024))) throw badRequest('List the lens\'s stops like this: 2, 2.9, 4.5, 6.3');
  return [...new Set(list)].sort((a, b) => a - b).join(',');
}

/** Check and tidy the fields above where they're present. */
export function checkExposure(fields) {
  if ('focus' in fields) fields.focus = parseFocus(fields.focus);
  if (fields.exposure_mode != null && !Object.hasOwn(EXPOSURE_MODES, fields.exposure_mode)) throw badRequest('Unknown exposure mode');
  return fields;
}

const MODE_NAME = { manual: 'manual', program: 'program', aperture: 'aperture priority', shutter: 'shutter priority' };

/** One exposure in words, for the tags of a multiple exposure. */
export function exposureText(e, lensName) {
  return [e.aperture && `f/${e.aperture}`, e.shutter, e.exposure_comp && `${e.exposure_comp > 0 ? '+' : ''}${+e.exposure_comp.toFixed(1)} EV`, lensName,
    e.focus && (e.focus === 'inf' ? 'focus ∞' : `focus ${e.focus} m`), MODE_NAME[e.exposure_mode], e.filter, e.notes].filter(Boolean).join(', ');
}
