import path from 'node:path';

export class PathError extends Error {
  constructor(msg) { super(msg); this.statusCode = 400; }
}

/** Normalise a user-supplied path relative to the photos root. Throws on traversal. */
export function toRelative(root, rel = '') {
  if (typeof rel !== 'string') throw new PathError('path must be a string');
  if (rel.includes('\0')) throw new PathError('invalid path');
  const abs = path.resolve(root, '.' + path.sep + rel.replace(/^[/\\]+/, ''));
  const back = path.relative(root, abs);
  if (back === '') return '';
  if (back.startsWith('..') || path.isAbsolute(back)) throw new PathError('path escapes the photos root');
  return back.split(path.sep).join('/');
}

/** Resolve a user-supplied relative path to an absolute path guaranteed inside root. */
export function safeResolve(root, rel = '') {
  const r = toRelative(root, rel);
  return r === '' ? path.resolve(root) : path.resolve(root, r);
}

/** Cameras' own raw formats. Glassine only reads these: what it knows about the frame goes in an .xmp file beside them. DNG isn't one, as it can be written to safely. */
const RAW_EXT = new Set(['.3fr', '.arw', '.cr2', '.cr3', '.crw', '.dcr', '.erf', '.fff', '.gpr', '.iiq', '.kdc', '.mef', '.mos', '.mrw', '.nef', '.nrw', '.orf', '.pef', '.raf', '.raw', '.rw2', '.rwl', '.sr2', '.srf', '.srw', '.x3f']);
export const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.tif', '.tiff', '.dng', ...RAW_EXT]);
export const isImage = (name) => IMAGE_EXT.has(path.extname(name).toLowerCase());
export const isRaw = (name) => RAW_EXT.has(path.extname(name).toLowerCase());
export const stemOf = (name) => name.slice(0, name.length - path.extname(name).length);

/** One folder's images, in order. A raw file with a JPEG, TIFF or DNG of the same name is that image's original, not another scan. */
export function pickImages(names) {
  const images = names.filter(isImage);
  const made = new Set(images.filter((n) => !isRaw(n)).map((n) => stemOf(n).toLowerCase()));
  return images.filter((n) => !isRaw(n) || !made.has(stemOf(n).toLowerCase())).sort(naturalCompare);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalCompare = (a, b) => collator.compare(a, b);

/** The configured photos root, or a clear error if none has been chosen yet. */
export function photosRoot(config) {
  if (!config.photosDir) {
    const e = new Error('Choose your photos folder in Settings first');
    e.statusCode = 409;
    throw e;
  }
  return config.photosDir;
}
