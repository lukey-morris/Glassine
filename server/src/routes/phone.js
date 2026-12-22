import fs from 'node:fs';
import { notFound } from '../util.js';
import { photoFile } from '../sync/photos.js';

/** Pairing and managing iPhones, for the Settings page. */
export default async function phoneRoutes(app, { db, config, phone }) {
  app.get('/api/phone', async () => phone.status());
  app.put('/api/phone', async (req) => { await phone.setEnabled(!!req.body?.enabled); return phone.status(); });
  app.post('/api/phone/pair', async () => phone.pairing());
  app.delete('/api/phone/devices/:id', async (req) => {
    if (!db.prepare('DELETE FROM sync_device WHERE id = ?').run(req.params.id).changes) throw notFound('Already removed');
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
