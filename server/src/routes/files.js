import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { safeResolve, isImage, photosRoot } from '../paths.js';
import { notFound, badRequest } from '../util.js';

const SIZES = { thumb: 400, print: 800, large: 1600 };

export default async function fileRoutes(app, { db, config, exiftool }) {
  const cacheDir = path.join(config.dataDir, 'thumbs');
  await fsp.mkdir(cacheDir, { recursive: true });
  const inflight = new Map();

  async function render(abs, width, out) {
    try {
      await sharp(abs, { failOn: 'none' }).rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true }).toFile(out + '.tmp');
    } catch (e) {
      // DNG and some TIFFs: fall back to the embedded preview via ExifTool.
      const tmp = out + '.embedded';
      let buf = null;
      for (const tag of ['PreviewImage', 'JpgFromRaw', 'OtherImage', 'ThumbnailImage']) {
        await fsp.rm(tmp, { force: true });
        await exiftool.run(['-b', `-${tag}`, '-W!', tmp, abs]).catch(() => null);
        if (fs.existsSync(tmp)) { buf = await fsp.readFile(tmp); await fsp.rm(tmp, { force: true }); if (buf.length) break; }
      }
      if (!buf?.length) throw e;
      await sharp(buf).rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 }).toFile(out + '.tmp');
    }
    await fsp.rename(out + '.tmp', out);
  }

  async function preview(rel, size, reply) {
    const abs = safeResolve(photosRoot(config), rel);
    if (!isImage(abs)) throw badRequest('Not an image');
    let st;
    try { st = await fsp.stat(abs); } catch { throw notFound('File not found'); }
    const width = SIZES[size] || SIZES.thumb;
    const key = crypto.createHash('sha1').update(`${rel}|${st.mtimeMs}|${st.size}|${width}`).digest('hex');
    const out = path.join(cacheDir, `${key}.jpg`);
    if (!fs.existsSync(out)) {
      if (!inflight.has(out)) inflight.set(out, render(abs, width, out).finally(() => inflight.delete(out)));
      await inflight.get(out);
    }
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
}
