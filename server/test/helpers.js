import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { buildApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { config as baseConfig } from '../src/config.js';

export async function makeApp({ fileDb = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-'));
  const photos = path.join(tmp, 'photos');
  const config = { ...baseConfig, dataDir: path.join(tmp, 'data'), photosDir: null, photosDirFromEnv: false, webDir: path.join(tmp, 'noweb'),
    icloudDir: path.join(tmp, 'no-icloud', 'Glassine', 'Documents') }; // never the real one on a Mac
  fs.mkdirSync(photos, { recursive: true });
  const db = openDb(fileDb ? path.join(config.dataDir, 'glassine.db') : ':memory:');
  const app = await buildApp(config, { db, logger: false });
  const call = async (method, url, payload) => {
    const res = await app.inject({ method, url, payload });
    let body = null;
    try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  return { app, db, config, tmp, photos, call };
}

/** A JPEG that looks like an X-A3 camera scan. */
export async function fujiScan(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#884422' } }).jpeg().toFile(file);
  execFileSync('exiftool', ['-q', '-overwrite_original',
    '-Make=FUJIFILM', '-Model=X-A3', '-LensMake=FUJIFILM', '-LensModel=XC16-50mmF3.5-5.6 OIS II',
    '-SerialNumber=93X12345', '-LensSerialNumber=12A3456', '-FNumber=8', '-ExposureTime=1/60', '-ISO=200',
    '-FocalLength=50', '-FocalLengthIn35mmFormat=75', '-Flash#=16', '-ExposureProgram#=2', '-MeteringMode#=5',
    '-DateTimeOriginal=2026:12:01 20:00:00', file]);
}

export const readTags = (file) => JSON.parse(execFileSync('exiftool', ['-config', baseConfig.exiftoolConfig, '-j', '-G1', '-a', file]).toString())[0];
