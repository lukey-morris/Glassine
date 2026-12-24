// The iPhone app's connection. The main server only listens on this computer, so this is a second,
// encrypted server on the local network that knows just the routes below. It's off until turned on
// in Settings, and every request except pairing needs a paired phone's token.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import Fastify from 'fastify';
import { HttpError, badRequest } from '../util.js';
import { getSetting, putSetting } from '../routes/settings.js';
import { loadIdentity } from './cert.js';
import { applyOps, phoneState } from './ops.js';
import { Relay } from './relay.js';
import { savePhoto } from './photos.js';
import { sheet, sheets, sheetPicture } from './sheets.js';

const PAIR_MINUTES = 10;
const PROTOCOL = 1;
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Names and addresses the phone can try, the most lasting first. */
function hosts() {
  let name = os.hostname();
  if (process.platform === 'darwin') {
    // os.hostname() can be a name from the router; this is the one a Mac announces to other Apple devices.
    try { name = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: 2000 }).trim(); } catch { /* keep the host name */ }
  }
  const local = `${name.split('.')[0]}.local`;
  const ips = Object.entries(os.networkInterfaces()).sort(([a], [b]) => a.localeCompare(b)).flatMap(([, l]) => l)
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);
  return [local, ...ips.slice(0, 4)];
}

export class PhoneSync {
  constructor(app, { db, config, previews }) {
    Object.assign(this, { app, db, config, previews, server: null, port: null, error: null, code: null, relay: new Relay(app, { db, config }) });
  }

  get enabled() { return getSetting(this.db, 'phone_sync') === '1'; }

  async setEnabled(on) {
    putSetting(this.db, 'phone_sync', on ? '1' : '0');
    if (on) await this.start(); else await this.stop();
  }

  async start() {
    this.relay.start();
    if (this.server) return;
    this.error = null;
    try {
      this.identity = loadIdentity(this.config.dataDir);
      const server = this.build();
      try { await server.listen({ host: this.config.syncHost, port: this.config.syncPort }); } catch (e) { await server.close(); throw e; }
      this.server = server;
      this.port = server.server.address().port;
    } catch (e) {
      this.error = e.code === 'EADDRINUSE' ? `Another program is using port ${this.config.syncPort}.` : e.message;
    }
  }

  async stop() {
    const s = this.server;
    this.server = this.port = this.code = null;
    await this.relay.stop();
    await s?.close();
  }

  status() {
    return {
      enabled: this.enabled, running: !!this.server, error: this.error, port: this.port, relay: this.relay.status(),
      devices: this.db.prepare('SELECT id, name, paired_at, last_seen FROM sync_device ORDER BY id').all(),
    };
  }

  /** A pairing link for the QR code. It works once, for a few minutes. */
  pairing() {
    if (!this.server) throw new HttpError(409, this.error || 'Turn on iPhone sync first');
    const secret = crypto.randomBytes(18).toString('base64url');
    const expires = Date.now() + PAIR_MINUTES * 60000;
    this.code = { hash: hash(secret), expires };
    const q = new URLSearchParams({ v: PROTOCOL, h: hosts().join(','), p: this.port, f: this.identity.fingerprint, c: secret });
    return { url: `glassine://pair?${q}`, expires_at: new Date(expires).toISOString() };
  }

  device(req) {
    const token = String(req.headers.authorization || '').match(/^Bearer (\S+)$/)?.[1];
    const row = token && this.db.prepare('SELECT * FROM sync_device WHERE token_hash = ?').get(hash(token));
    if (!row) throw new HttpError(401, 'This device isn\'t paired with Glassine any more. Pair it again from Settings on your computer.');
    this.db.prepare('UPDATE sync_device SET last_seen = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
    return row;
  }

  build() {
    const { db, app, config, previews } = this;
    const s = Fastify({ https: { key: this.identity.key, cert: this.identity.cert, minVersion: 'TLSv1.2' }, logger: false, bodyLimit: 2 * 1024 * 1024, forceCloseConnections: true });
    s.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: 12 * 1024 * 1024 }, (_r, body, done) => done(null, body));
    s.setErrorHandler((err, _req, reply) => {
      const code = err.statusCode >= 400 ? err.statusCode : 500;
      if (code >= 500) app.log.error(err);
      reply.code(code).send({ error: code >= 500 ? 'Something went wrong on your computer' : err.message });
    });

    s.post('/sync/pair', async (req) => {
      const { code, name } = req.body || {};
      const ok = this.code && this.code.expires > Date.now() && typeof code === 'string'
        && crypto.timingSafeEqual(Buffer.from(hash(code)), Buffer.from(this.code.hash));
      if (!ok) throw new HttpError(403, 'That pairing code has expired. Show a new one on your computer and scan it again.');
      this.code = null;
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sync_device (name, token_hash) VALUES (?, ?)').run(String(name || 'iPhone').slice(0, 80), hash(token));
      return { token, computer: hosts()[0].replace(/\.local$/, '') };
    });

    s.register(async (r) => {
      r.addHook('onRequest', async (req) => { this.device(req); });
      r.get('/sync/state', async () => ({ ...phoneState(db), relay: this.relay.settings, sheets: 1 })); // sheets: this version sends contact sheets
      r.post('/sync/push', async (req) => {
        const ops = req.body?.ops;
        if (!Array.isArray(ops) || ops.length > 500) throw badRequest('Expected up to 500 changes');
        return { results: await applyOps(app, db, ops) };
      });
      // Contact sheets, for the iPad. Only smaller copies of the scans are sent, and only on this network.
      r.get('/sync/sheets', async () => ({ sheets: sheets(db) }));
      r.get('/sync/sheets/:id', async (req) => sheet(db, previews, req.params.id));
      r.get('/sync/scans/:id', async (req, reply) => {
        const gone = () => reply.raw.destroyed;
        const file = await sheetPicture(db, previews, req.params.id, req.query.size, gone);
        if (!file) throw new HttpError(503, 'No longer needed');
        return reply.type('image/jpeg').send(fs.createReadStream(file));
      });
      r.put('/sync/photos/:cid', async (req, reply) => {
        await savePhoto(db, config, req.params.cid, req.body);
        reply.code(204);
      });
    });
    return s;
  }
}
