import fsp from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, toRelative, pickImages, naturalCompare, photosRoot } from '../paths.js';
import { notFound, badRequest } from '../util.js';

export async function listImages(root, rel) {
  const abs = safeResolve(root, rel);
  let entries;
  try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
  catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw notFound('Folder not found'); throw e; }
  const base = toRelative(root, rel);
  return pickImages(entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name))
    .map((name) => ({ name, path: base ? `${base}/${name}` : name }));
}

export default async function fsRoutes(app, { config }) {
  app.get('/api/fs', async (req) => {
    const rel = toRelative(photosRoot(config), req.query.path || '');
    const abs = safeResolve(photosRoot(config), rel);
    let entries;
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (e) {
      if (e.code === 'ENOENT') throw notFound('Folder not found');
      if (e.code === 'ENOTDIR') throw badRequest('Not a folder');
      throw e;
    }
    const visible = entries.filter((e) => !e.name.startsWith('.') && !e.name.startsWith('@'));
    const dirs = visible.filter((e) => e.isDirectory()).map((e) => e.name).sort(naturalCompare);
    const images = pickImages(visible.filter((e) => e.isFile()).map((e) => e.name));
    return {
      path: rel,
      parent: rel ? path.posix.dirname(rel).replace(/^\.$/, '') : null,
      dirs: dirs.map((name) => ({ name, path: rel ? `${rel}/${name}` : name })),
      images: images.map((name) => ({ name, path: rel ? `${rel}/${name}` : name })),
    };
  });
}
