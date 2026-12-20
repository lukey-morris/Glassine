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

export const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.tif', '.tiff', '.dng']);
export const isImage = (name) => IMAGE_EXT.has(path.extname(name).toLowerCase());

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
