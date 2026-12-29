import { shutterSeconds, expiredSuggestion } from './film.js';
import { EXPOSURE_MODES, exposureText } from './exposure.js';

// Fuji (or any digitising camera) leftovers that would mislead once the file
// describes the film shot. Cleared on every write.
export const CLEAR_TAGS = [
  'MakerNotes:all',
  'EXIF:LensMake',
  'EXIF:LensSerialNumber',
  'EXIF:SerialNumber',
  'EXIF:FocalLengthIn35mmFormat',
  'EXIF:Flash',
  'EXIF:MeteringMode',
  // Extra APEX/lens fields the X-A3 writes that would contradict the film data.
  'EXIF:LensInfo',
  'EXIF:ShutterSpeedValue',
  'EXIF:BrightnessValue',
  'EXIF:MaxApertureValue',
  'EXIF:SensitivityType',
  'EXIF:RecommendedExposureIndex',
];

const exifDate = (s) => {
  if (!s) return null;
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return { day: `${m[1]}:${m[2]}:${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}:${m[6] || '00'}` : null };
};

/** Rating and flag tags. Only for frames rated in Glassine, so a rating made elsewhere survives. */
export function ratingTags(frame) {
  const t = [];
  if (frame?.rating != null) t.push({ tag: 'XMP-xmp:Rating', value: String(frame.rating) });
  if (frame?.flag != null) t.push({ tag: 'XMP-xmpDM:pick', value: String(frame.flag) });
  return t;
}
/** What ratingTags() would leave in the file, for comparing with scan_file.rating_written. */
export const ratingKey = (frame) => (frame?.rating == null && frame?.flag == null ? null : `${frame.rating ?? ''},${frame.flag ?? ''}`);

// Frame sizes in millimetres. On 120 the number of frames says which it is.
const ON_120 = { 16: [56, 41.5], 15: [56, 41.5], 12: [56, 56], 10: [56, 70], 9: [56, 76], 8: [56, 84] };
/** The focal length that sees as much on 35mm film, by the frame's diagonal. Null when the frame's size isn't known. */
function fullFrame(mm, roll, own) {
  const size = { '35mm': [36, 24], half_frame: [18, 24], 120: ON_120[roll.exposures] }[roll.format] ?? (own?.width_mm && own.height_mm ? [own.width_mm, own.height_mm] : null);
  return mm && size ? Math.round((mm * Math.hypot(36, 24)) / Math.hypot(...size)) : null;
}

const typeKeyword = { bw: 'bw', colour_neg: 'colour', slide: 'colour' };

/**
 * Build the ordered tag assignments for one scan file. Returns
 * [{ tag, value }] where value === '' means "clear this tag".
 * `ctx` = { roll, stock, camera, frame, lens, frameSize }. frameSize is a film format of your own: { width_mm, height_mm }.
 */
export function buildTags({ roll, stock, camera, frame, lens, lensById, frameSize }) {
  const t = [];
  const set = (tag, value) => t.push({ tag, value: value == null ? '' : String(value) });

  for (const tag of CLEAR_TAGS) set(tag, '');

  // Aperture and shutter that Quick Shot only carried over are guesses until confirmed.
  const assumed = new Set((frame?.assumed || '').split(','));
  const aperture = assumed.has('aperture') ? null : frame?.aperture;
  const shutter = assumed.has('shutter') ? null : frame?.shutter;

  // Without an explicit Make/Model, split the display name: "Leica M4" → Leica / M4.
  const parts = (camera?.name || '').trim().split(/\s+/).filter(Boolean);
  set('EXIF:Make', camera?.make || parts[0]);
  set('EXIF:Model', camera?.model || (parts.length > 1 ? parts.slice(1).join(' ') : parts[0]));

  set('EXIF:LensModel', lens?.name);
  set('XMP-aux:Lens', lens?.name);
  set('EXIF:FocalLength', lens?.focal_mm);
  set('EXIF:LensMake', lens?.make);
  set('EXIF:LensSerialNumber', lens?.serial);
  set('EXIF:SerialNumber', camera?.serial);
  set('XMP-aux:SerialNumber', camera?.serial);
  set('EXIF:FocalLengthIn35mmFormat', fullFrame(lens?.focal_mm, roll, frameSize));

  set('EXIF:FNumber', aperture);
  set('EXIF:ApertureValue', aperture);

  const secs = shutterSeconds(shutter);
  set('EXIF:ExposureTime', secs == null ? null : shutter.trim().replace(/[″"s]$/i, ''));
  set('EXIF:ExposureCompensation', frame?.exposure_comp);

  set('EXIF:ExposureProgram', EXPOSURE_MODES[frame?.exposure_mode]);
  set('EXIF:SubjectDistance', frame?.focus);

  set('EXIF:ISO', roll.shot_iso ?? stock?.box_iso);

  // EXIF dates need a time, so they're only set when the frame's time is known. Otherwise the
  // day alone (the frame's, else the day the roll was loaded) goes in XMP, which allows that.
  const taken = exifDate(frame?.taken_at);
  const stamp = taken?.time ? `${taken.day} ${taken.time}` : null;
  set('EXIF:DateTimeOriginal', stamp);
  set('EXIF:CreateDate', stamp);
  set('XMP:DateCreated', stamp || taken?.day || exifDate(roll.loaded_on)?.day);

  // The frame's own point, else the roll's when the frame is at the roll's place.
  const at = frame?.lat != null || frame?.location ? frame : roll;
  if (at.lat != null && at.lng != null) {
    set('EXIF:GPSLatitude', Math.abs(at.lat));
    set('EXIF:GPSLatitudeRef', at.lat >= 0 ? 'N' : 'S');
    set('EXIF:GPSLongitude', Math.abs(at.lng));
    set('EXIF:GPSLongitudeRef', at.lng >= 0 ? 'E' : 'W');
  } else {
    for (const g of ['EXIF:GPSLatitude', 'EXIF:GPSLatitudeRef', 'EXIF:GPSLongitude', 'EXIF:GPSLongitudeRef']) set(g, '');
  }

  // Free-text place name: the frame's own, else the roll's. Lightroom shows it as IPTC Sublocation.
  const location = frame?.location || roll.location;
  set('XMP-iptcCore:Location', location);

  set('XMP-dc:Description', frame?.notes);
  set('EXIF:ImageDescription', frame?.notes);

  const stockName = stock ? `${stock.manufacturer} ${stock.name}` : null;
  const keywords = [
    stockName && `film:${stockName}`,
    roll.code && `roll:${roll.code}`,
    camera?.name && `camera:${camera.name}`,
    stock?.process && `process:${stock.process}`,
    stock?.type && `type:${typeKeyword[stock.type]}`,
    roll.lab && `lab:${roll.lab}`,
    roll.scanned_by && `scanned:${roll.scanned_by}`,
    ...(frame?.filter || '').split(',').map((f) => f.trim()).filter(Boolean).map((f) => `filter:${f}`),
  ].filter(Boolean);
  // Repeating a list tag within one command builds the list (first one replaces).
  if (keywords.length) {
    for (const k of keywords) set('XMP-dc:Subject', k);
    for (const k of keywords) set('IPTC:Keywords', k);
  } else {
    set('XMP-dc:Subject', '');
    set('IPTC:Keywords', '');
  }

  const exp = expiredSuggestion(roll.expires_on, stock?.box_iso || 100,
    roll.loaded_on ? new Date(roll.loaded_on) : new Date());
  set('XMP-film:Stock', stockName);
  set('XMP-film:BoxISO', stock?.box_iso);
  set('XMP-film:ShotISO', roll.shot_iso ?? stock?.box_iso);
  set('XMP-film:Process', stock?.process);
  set('XMP-film:Format', roll.format);
  set('XMP-film:RollCode', roll.code);
  set('XMP-film:FrameNumber', frame?.number);
  set('XMP-film:Lab', roll.lab);
  set('XMP-film:DevNotes', roll.dev_notes);
  set('XMP-film:ScanSetup', roll.scan_setup);
  set('XMP-film:ScannedBy', roll.scanned_by);
  set('XMP-film:Location', location);
  set('XMP-film:Filter', frame?.filter);
  // EXIF holds one exposure, so a multiple exposure lists them all here.
  const more = frame?.exposures || [];
  set('XMP-film:Exposures', more.length ? [{ ...frame, notes: null, aperture, shutter }, ...more].map((e, i) => `${i + 1}: ${exposureText(e, (i ? lensById?.get(e.lens_id) : lens)?.name) || 'not recorded'}`).join(' | ') : null);
  set('XMP-film:Expired', roll.expires_on ? (exp ? `yes (${exp.years_past}y at load)` : 'no') : null);

  return [...t, ...ratingTags(frame)];
}

// Where each EXIF tag goes in an .xmp file. The ones left out are only cleared from the file itself, or have an XMP twin already.
const XMP_TAG = {
  Make: 'XMP-tiff:Make', Model: 'XMP-tiff:Model', LensModel: 'XMP-exifEX:LensModel', FocalLength: 'XMP-exif:FocalLength', FNumber: 'XMP-exif:FNumber', ApertureValue: 'XMP-exif:ApertureValue',
  ExposureTime: 'XMP-exif:ExposureTime', ExposureCompensation: 'XMP-exif:ExposureCompensation', ExposureProgram: 'XMP-exif:ExposureProgram', SubjectDistance: 'XMP-exif:SubjectDistance',
  LensMake: 'XMP-exifEX:LensMake', LensSerialNumber: 'XMP-exifEX:LensSerialNumber', FocalLengthIn35mmFormat: 'XMP-exif:FocalLengthIn35mmFormat',
  ISO: 'XMP-exif:ISO', DateTimeOriginal: 'XMP-exif:DateTimeOriginal', CreateDate: 'XMP-xmp:CreateDate',
};
/** The same tags for the .xmp file beside a raw scan. */
export function sidecarTags(tags) {
  const value = (t) => tags.find((x) => x.tag === t)?.value;
  const out = [];
  for (const t of tags) {
    const [group, name] = t.tag.split(':');
    if (group.startsWith('XMP')) out.push(t.tag === 'XMP:DateCreated' ? { ...t, tag: 'XMP-photoshop:DateCreated' } : t);
    else if (group === 'EXIF' && XMP_TAG[name]) out.push({ ...t, tag: XMP_TAG[name] });
    else if (t.tag === 'EXIF:GPSLatitude' || t.tag === 'EXIF:GPSLongitude') {
      const minus = ['S', 'W'].includes(value(`${t.tag}Ref`)) ? '-' : ''; // XMP has no separate N, S, E or W
      out.push({ tag: `XMP-exif:${name}`, value: t.value && minus + t.value });
    }
  }
  return out;
}

// ExifTool's -E option decodes HTML entities on write, which lets values
// carry newlines through the line-based argfile safely.
const escapeValue = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/\r?\n/g, '&#xa;').replace(/\r/g, '&#xa;');

/** Turn tag assignments into ExifTool args for one file write. */
export function writeArgs(tags, absPath) {
  const args = ['-E', '-overwrite_original', '-charset', 'filename=utf8', '-codedcharacterset=utf8'];
  for (const { tag, value } of tags) args.push(`-${tag}=${escapeValue(value)}`);
  args.push(absPath);
  return args;
}
