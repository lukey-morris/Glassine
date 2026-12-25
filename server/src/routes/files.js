import fsp from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { safeResolve, isImage, isRaw, photosRoot } from '../paths.js';
import { notFound, badRequest, eachOf } from '../util.js';

const SIZES = { thumb: 400, print: 800, large: 1600 };

/**
 * Previews are made a few at a time. Reading a big scan holds up every other file the app wants to read,
 * so a page full of them would otherwise freeze the rest of the app. The newest request goes first,
 * because that's what is on screen; previews made ahead of time after an import wait for a quiet moment,
 * and leave room for one that's needed now.
 */
export class PreviewQueue {
  constructor(limit = Math.min(4, Math.max(2, os.availableParallelism() - 2))) { this.limit = limit; this.running = 0; this.closed = false; this.now = []; this.later = []; }
  add(work, { later = false, gone = () => false } = {}) {
    if (this.closed) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      (later ? this.later : this.now).push({ work, gone, resolve, reject });
      this.next();
    });
  }
  next() {
    while (this.running < this.limit) {
      const job = this.now.pop() ?? (this.running < this.limit / 2 ? this.later.shift() : null);
      if (!job) return;
      if (job.gone()) { job.resolve(false); continue; } // nobody is waiting for it any more
      this.running++;
      Promise.resolve().then(job.work).then(() => job.resolve(true), job.reject).finally(() => { this.running--; this.next(); });
    }
  }
  close() { this.closed = true; for (const j of [...this.now.splice(0), ...this.later.splice(0)]) j.resolve(false); }
}

/** A file OneDrive, iCloud or similar hasn't downloaded to this computer yet: it has a size, but takes up no space. */
const inCloud = (st) => st.size > 0 && st.blocks === 0;
/** Opening such a file downloads it, which can take many seconds. */
async function download(abs) { for await (const _ of fs.createReadStream(abs, { highWaterMark: 1 << 20 })); }

export default async function fileRoutes(app, { db, config, exiftool, activity, previews }) {
  const cacheDir = path.join(config.dataDir, 'thumbs');
  await fsp.mkdir(cacheDir, { recursive: true });
  const queue = new PreviewQueue();
  const downloads = new PreviewQueue(8); // mostly waiting, so they don't take up the places of previews that can be made now
  const inflight = new Map(); // file being made → { later, waiting, made }

  /** The biggest picture stored inside a raw or DNG file, turned the right way up. null if there is none. */
  async function embedded(abs, out) {
    const tmp = out + '.embedded';
    let best = null;
    for (const tag of ['JpgFromRaw', 'PreviewImage', 'OtherImage', 'ThumbnailImage']) {
      await fsp.rm(tmp, { force: true });
      await exiftool.run(['-b', `-${tag}`, '-W!', tmp, abs]).catch(() => null);
      const buf = await fsp.readFile(tmp).catch(() => null);
      const size = buf?.length ? await sharp(buf).metadata().catch(() => null) : null;
      if (size && Math.max(size.width, size.height) > (best?.edge ?? 0)) best = { buf, edge: Math.max(size.width, size.height), orientation: size.orientation };
      if (best?.edge >= SIZES.large) break;
    }
    await fsp.rm(tmp, { force: true });
    if (!best) return null;
    // Many cameras note which way up it is only in the raw file itself.
    if (!best.orientation) best.orientation = Number((await exiftool.run(['-s3', '-n', '-Orientation', abs])).stdout.trim()) || 1;
    return best;
  }

  async function render(abs, width, out) {
    const save = (img) => img.resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(out + '.tmp');
    // unlimited: edited TIFFs can carry more extra data (layers, history) than the reader allows by default.
    const whole = () => sharp(abs, { failOn: 'none', unlimited: true });
    // Read as a picture, a raw or DNG file often gives only its thumbnail. A DNG from a scanner holds the real thing.
    let inside = null;
    if (isRaw(abs) || /\.dng$/i.test(abs)) {
      inside = await embedded(abs, out);
      const own = inside && inside.edge < width && await whole().metadata().catch(() => null);
      if (own && Math.max(own.width, own.height) > inside.edge) inside = null;
    }
    try {
      if (!inside) await save(whole().rotate());
    } catch (e) {
      inside = await embedded(abs, out); // some TIFFs
      if (!inside) throw e;
    }
    if (inside) await save(sharp(await sharp(inside.buf).withMetadata({ orientation: inside.orientation }).toBuffer()).rotate());
    await fsp.rename(out + '.tmp', out);
  }

  /** The preview's file, made if needed. null if everyone who wanted it has left. */
  async function make(rel, size, { later = false, gone } = {}) {
    const abs = safeResolve(photosRoot(config), rel);
    if (!isImage(abs)) throw badRequest('Not an image');
    let st;
    try { st = await fsp.stat(abs); } catch { throw notFound('File not found'); }
    const width = SIZES[size] || SIZES.thumb;
    // 2: DNG previews made before 1.0.0 could be blown-up thumbnails.
    const key = crypto.createHash('sha1').update(`${rel}|${st.mtimeMs}|${st.size}|${width}${/\.dng$/i.test(rel) ? '|2' : ''}`).digest('hex');
    const out = path.join(cacheDir, `${key}.jpg`);
    if (await fsp.access(out).then(() => true, () => false)) return out;
    let job = inflight.get(out);
    if (!job || (job.later && !later)) {
      job = { later, waiting: new Set([gone || (() => false)]) };
      const mine = job;
      const turn = { later, gone: () => !later && [...mine.waiting].every((g) => g()) };
      const here = inCloud(st) ? downloads.add(() => download(abs), turn) : Promise.resolve(true);
      job.made = here.then((ok) => ok && queue.add(async () => {
        if (await fsp.access(out).then(() => true, () => false)) return; // made meanwhile by another request
        await render(abs, width, out);
      }, turn))
        .finally(() => { if (inflight.get(out) === mine) inflight.delete(out); });
      inflight.set(out, job);
    }
    job.waiting.add(gone || (() => false));
    return (await job.made) ? out : null;
  }

  async function preview(rel, size, reply) {
    const out = await make(rel, size, { gone: () => reply.raw.destroyed });
    if (!out) return reply.code(503).send({ error: 'No longer needed' });
    reply.header('Cache-Control', 'private, max-age=86400').type('image/jpeg');
    return reply.send(fs.createReadStream(out));
  }

  app.get('/api/files/:scanId/preview', async (req, reply) => {
    const s = db.prepare('SELECT path FROM scan_file WHERE id = ?').get(req.params.scanId);
    if (!s) throw notFound('Scan not found');
    return preview(s.path, req.query.size, reply);
  });

  // Preview any image under /photos by path (used by the ingest screen before commit).
  app.get('/api/fs/preview', async (req, reply) => preview(String(req.query.path || ''), req.query.size, reply));

  previews.make = make;
  /** Changes when the file does. null if it isn't there. */
  previews.version = async (rel) => {
    const st = await fsp.stat(safeResolve(photosRoot(config), rel)).catch(() => null);
    return st && crypto.createHash('sha1').update(`${rel}|${st.mtimeMs}|${st.size}`).digest('hex').slice(0, 16);
  };

  /** Make the Library's previews ahead of time, so new folders open quickly. */
  previews.prepare = async (paths) => {
    if (!paths.length) return;
    const job = activity.start('Making previews', paths.length);
    let failed = 0;
    const root = photosRoot(config);
    const away = new Set();
    await eachOf(paths, 8, async (p) => { const st = await fsp.stat(safeResolve(root, p)).catch(() => null); if (st && inCloud(st)) away.add(p); });
    const tell = () => job.set({ detail: away.size ? `Waiting for ${away.size} to download from the cloud` : null });
    tell();
    await Promise.all(paths.map((p) => make(p, 'thumb', { later: true }).catch(() => { failed++; }).then(() => { job.step(); if (away.delete(p)) tell(); })));
    job.finish(failed ? `Previews ready. ${failed} file${failed === 1 ? '' : 's'} couldn't be read.` : 'Previews ready');
  };
  app.addHook('onClose', async () => { queue.close(); downloads.close(); });
}
