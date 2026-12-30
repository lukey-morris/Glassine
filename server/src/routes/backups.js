import fs from 'node:fs';
import path from 'node:path';
import { putSetting } from './settings.js';
import { badRequest } from '../util.js';

export default async function backupRoutes(app, { db, backups, group }) {
  const state = () => ({ dir: backups.dir, default_dir: backups.defaultDir, custom: backups.dir !== backups.defaultDir, error: backups.error, backups: backups.all() });

  app.get('/api/backups', async () => state());

  app.post('/api/backups', async () => { backups.create('manual'); return state(); });

  app.post('/api/backups/restore', async (req) => {
    backups.check(backups.find(req.body?.name)); // before Sync is turned off for it
    if (group.on) await group.turnOff();
    return backups.restore(req.body?.name);
  });

  // Choose where backups go, e.g. an iCloud Drive or NAS folder. null = the app's own folder.
  app.put('/api/backups/folder', async (req) => {
    const dir = req.body?.dir;
    if (dir) {
      if (!path.isAbsolute(dir)) throw badRequest('Use a full path');
      try { if (!fs.statSync(dir).isDirectory()) throw 0; fs.accessSync(dir, fs.constants.W_OK); }
      catch { throw badRequest('That folder does not exist or can\'t be written to'); }
      putSetting(db, 'backup_dir', path.resolve(dir));
    } else db.prepare("DELETE FROM setting WHERE key = 'backup_dir'").run();
    backups.daily(); // so the new folder has a copy straight away
    return state();
  });
}
