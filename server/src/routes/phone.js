import fs from 'node:fs';
import { notFound, HttpError } from '../util.js';
import { photoFile } from '../sync/photos.js';

/** Pairing and managing iPhones, for the Settings page. */
export default async function phoneRoutes(app, { db, config, phone }) {
  app.get('/api/phone', async () => phone.status());
  app.put('/api/phone', async (req) => { await phone.setEnabled(!!req.body?.enabled); return phone.status(); });
  app.put('/api/phone/relay', async (req) => {
    if (!phone.enabled) throw new HttpError(409, 'Turn on iPhone sync first');
    const { enabled, url } = req.body || {};
    if (typeof enabled === 'boolean') await phone.relay.setEnabled(enabled);
    if (url !== undefined) await phone.relay.setUrl(url);
    return phone.status();
  });
  app.post('/api/phone/relay/sync', async () => {
    const received = phone.enabled ? await phone.relay.syncNow() : 0;
    return { ...phone.status(), received };
  });
  app.get('/api/phone/relay/file', async (_req, reply) => {
    const { name, text } = phone.relay.file();
    return reply.type('application/octet-stream').header('Content-Disposition', `attachment; filename="${name}"`).header('Cache-Control', 'no-store').send(text);
  });
  app.post('/api/phone/pair', async () => phone.pairing());
  app.delete('/api/phone/devices/:id', async (req) => {
    const device = db.prepare('SELECT * FROM sync_device WHERE id = ?').get(req.params.id);
    if (!device) throw notFound('Already removed');
    db.prepare('DELETE FROM sync_device WHERE id = ?').run(device.id);
    await phone.relay.forget(device);
    return phone.status();
  });

  app.get('/api/frames/:id/photo', async (req, reply) => {
    const name = db.prepare('SELECT photo FROM frame WHERE id = ?').pluck().get(req.params.id);
    if (!name || !fs.existsSync(photoFile(config, name))) throw notFound('No reference photo');
    return reply.type('image/jpeg').header('Cache-Control', 'no-cache').send(fs.createReadStream(photoFile(config, name)));
  });
  app.delete('/api/frames/:id/photo', async (req, reply) => {
    const name = db.prepare('SELECT photo FROM frame WHERE id = ?').pluck().get(req.params.id);
    if (!name) throw notFound('No reference photo');
    db.prepare('UPDATE frame SET photo = NULL WHERE id = ?').run(req.params.id);
    fs.rmSync(photoFile(config, name), { force: true });
    reply.code(204);
  });
}
