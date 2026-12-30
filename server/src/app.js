import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.js';
import { ExifTool } from './exiftool.js';
import { authHook } from './auth.js';
import gearRoutes from './routes/gear.js';
import rollRoutes from './routes/rolls.js';
import frameRoutes from './routes/frames.js';
import fsRoutes from './routes/fs.js';
import scanRoutes from './routes/scans.js';
import exifRoutes from './routes/exif.js';
import fileRoutes from './routes/files.js';
import libraryRoutes from './routes/library.js';
import searchRoutes from './routes/search.js';
import insightRoutes from './routes/insights.js';
import backupRoutes from './routes/backups.js';
import placeRoutes from './routes/places.js';
import barcodeRoutes from './routes/barcodes.js';
import phoneRoutes from './routes/phone.js';
import groupRoutes from './routes/group.js';
import { PhoneSync } from './sync/phone.js';
import { Group } from './sync/group.js';
import recipeRoutes from './routes/recipes.js';
import editRoutes from './routes/edits.js';
import formatRoutes from './routes/formats.js';
import renameRoutes from './routes/rename.js';
import activityRoutes, { Activity } from './activity.js';
import { Backups } from './backup.js';
import settingsRoutes, { applySettings } from './routes/settings.js';

export async function buildApp(config, { db, exiftool, logger = true } = {}) {
  db ??= openDb(path.join(config.dataDir, 'glassine.db'));
  applySettings(db, config);
  exiftool ??= new ExifTool({ bin: config.exiftoolBin, binArgs: config.exiftoolArgs, configFile: config.exiftoolConfig });

  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024 });
  app.decorate('db', db);
  app.decorate('exiftool', exiftool);

  app.addHook('onRequest', authHook);

  app.setErrorHandler((err, req, reply) => {
    const code = err.statusCode >= 400 ? err.statusCode : err.code === 'SQLITE_CONSTRAINT_CHECK' ? 400 : 500;
    if (code >= 500) req.log.error(err);
    reply.code(code).send({ error: code >= 500 ? 'Internal error: ' + err.message : err.message });
  });

  const backups = new Backups(db, config, app.log);
  app.decorate('backups', backups);
  const previews = { prepare: async () => {} }; // filled in by the file routes
  const phone = new PhoneSync(app, { db, config, previews });
  app.decorate('phone', phone);
  const group = new Group(app, { db, config, relay: phone.relay });
  app.decorate('group', group);
  const activity = new Activity();
  const deps = { db, config, exiftool, backups, phone, group, activity, previews };
  app.get('/api/health', async () => ({ ok: true, exiftool: await exiftool.version().catch(() => null) }));
  for (const r of [gearRoutes, rollRoutes, frameRoutes, fsRoutes, scanRoutes, exifRoutes, fileRoutes, libraryRoutes, searchRoutes, settingsRoutes, insightRoutes, backupRoutes, renameRoutes, placeRoutes, barcodeRoutes, phoneRoutes, groupRoutes, activityRoutes, recipeRoutes, formatRoutes, editRoutes]) {
    await app.register(r, deps);
  }

  if (fs.existsSync(path.join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDir, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html'); // SPA fallback
    });
  }

  backups.start();
  app.addHook('onReady', async () => { if (phone.enabled) await phone.start(); group.start(); });
  app.addHook('onClose', async () => { backups.stop(); await phone.stop(); await group.stop(); await exiftool.close(); db.close(); });
  return app;
}
