// Reference photos taken with the phone. They live in the app's own folder, never among the scans.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { badRequest, notFound } from '../util.js';

export const photoFile = (config, name) => path.join(config.dataDir, 'reference-photos', path.basename(name));

/** Keeps a reduced copy without its metadata, and replaces the frame's earlier photo. */
export async function savePhoto(db, config, clientId, body) {
  if (!Buffer.isBuffer(body)) throw badRequest('Expected a JPEG');
  const find = () => db.prepare('SELECT id, photo FROM frame WHERE client_id = ?').get(clientId);
  if (!find()) throw notFound('Frame not found');
  let jpeg;
  try { jpeg = await sharp(body).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer(); } catch { throw badRequest('That photo can\'t be read'); }
  const name = `${crypto.randomUUID()}.jpg`;
  await fs.mkdir(path.dirname(photoFile(config, name)), { recursive: true });
  await fs.writeFile(photoFile(config, name), jpeg);
  const frame = find(); // again: it may have changed while the file was written
  if (!frame) { await fs.rm(photoFile(config, name), { force: true }); throw notFound('Frame not found'); }
  db.prepare('UPDATE frame SET photo = ? WHERE id = ?').run(name, frame.id);
  if (frame.photo) await fs.rm(photoFile(config, frame.photo), { force: true });
}
