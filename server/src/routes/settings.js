import fs from 'node:fs';
import path from 'node:path';
import { badRequest } from '../util.js';

export const getSetting = (db, key) => db.prepare('SELECT value FROM setting WHERE key = ?').pluck().get(key) ?? null;
export const putSetting = (db, key, value) =>
  db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

/** Load stored settings into the runtime config (env PHOTOS_DIR wins). */
export function applySettings(db, config) {
  if (!config.photosDirFromEnv) config.photosDir = getSetting(db, 'photos_dir');
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

export default async function settingsRoutes(app, { db, config, exiftool }) {
  app.get('/api/settings', async () => ({
    photos_dir: config.photosDir,
    photos_dir_exists: !!config.photosDir && isDir(config.photosDir),
    photos_dir_locked: !!config.photosDirFromEnv,
    data_dir: config.dataDir,
    exiftool: await exiftool.version().catch(() => null),
  }));

  app.put('/api/settings', async (req) => {
    const b = req.body || {};
    if (b.photos_dir !== undefined) {
      if (config.photosDirFromEnv) throw badRequest('The photos folder is set by PHOTOS_DIR');
      const p = String(b.photos_dir || '').trim();
      if (!path.isAbsolute(p)) throw badRequest('Use a full path, e.g. /Users/you/Pictures/Film');
      const abs = path.resolve(p);
      if (!isDir(abs)) throw badRequest('That folder does not exist');
      putSetting(db, 'photos_dir', abs);
      config.photosDir = abs;
    }
    return { photos_dir: config.photosDir };
  });
}
