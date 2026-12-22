// Optional cloud sync, through one PHP file on the user's own website (see relay/README.md). Off unless they turn it on. The phone leaves its unsent changes there
// as one file; this collects them, and leaves the answers and a fresh copy of the library in return.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { badRequest, HttpError } from '../util.js';
import { getSetting, putSetting } from '../routes/settings.js';
import { applyOps, phoneState } from './ops.js';
import { savePhoto } from './photos.js';
import { boxId, open, seal } from './box.js';

// Web hosts can block an address that asks about ten times in three minutes, so ask no more than needed.
const TICK = 20000;
const FIRST = 60000, IDLE = 300000; // after the phone was heard from, slowing down to once in five minutes
const CHANGED = 120000; // at most this often for changes made here
const WINDOW = 180000, ROOM = 2; // a round can take 7 requests, so it waits until at most this many are recent
const MOST = 8; // requests in that time before the Sync button says to wait
const PHOTOS = 4; // collected in one round: web hosts turn away anyone who asks too often
const BUSY = 'The website is busy, so Glassine is waiting a little before it tries again.';
const NOT_RELAY = 'There\'s no Glassine file at that address. Check that glassine-relay.php is uploaded there.';
const FILE = 'glassine-relay.php';
const TEMPLATE = new URL('../../../relay/glassine-relay.php', import.meta.url);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** The relay's address, tidied. Only https, except on this computer. */
export function relayUrl(text) {
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`); } catch { throw badRequest('That isn\'t a web address'); }
  const here = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && here)) throw badRequest('The address has to start with https://');
  if (u.username || u.search || u.hash) throw badRequest(`Enter just the address, like https://example.com/${FILE}`);
  const path = /\.php$/.test(u.pathname) ? u.pathname : `${u.pathname.replace(/\/+$/, '')}/${FILE}`;
  return u.origin + path;
}

export class Relay {
  constructor(app, { db, config }) {
    Object.assign(this, { app, db, config, boxes: new Map(), timer: null, running: null, error: null, checked: null, strikes: 0, busyUntil: 0, last: 0, quiet: 0, changes: null, asked: [] });
  }

  get enabled() { return getSetting(this.db, 'relay_on') === '1'; }
  get settings() { const url = getSetting(this.db, 'relay_url'); return this.enabled && url ? { url, key: this.key } : null; }
  status() { return { enabled: this.enabled, url: getSetting(this.db, 'relay_url') || null, error: this.error, checked_at: this.checked }; }

  /** Made once, so a file already on the website keeps working. */
  get key() {
    let key = getSetting(this.db, 'relay_key');
    if (!key) putSetting(this.db, 'relay_key', key = crypto.randomBytes(24).toString('hex'));
    return key;
  }

  /** The file to put on the website. It holds a fingerprint of the key, not the key. */
  file() { return { name: FILE, text: fs.readFileSync(TEMPLATE, 'utf8').replace('GLASSINE_KEY_SHA256', sha256(this.key)) }; }

  /** The switch. Off takes everything back off the website, except a note telling the phones to stop using it. */
  async setEnabled(on) {
    await this.stop();
    const relay = this.settings;
    putSetting(this.db, 'relay_on', on ? '1' : '0');
    this.error = this.checked = null;
    this.boxes.clear();
    if (on) return this.start();
    if (relay) for (const d of this.db.prepare('SELECT * FROM sync_device').all()) await this.goodbye(relay, d).catch(() => {});
    return undefined;
  }
  async goodbye(relay, { token_hash: hash }) {
    const box = boxId(hash);
    await this.ask(relay, 'empty', { box });
    await this.ask(relay, 'put', { box, file: 'computer' }, seal(hash, 'computer', Buffer.from(JSON.stringify({ at: Date.now(), off: true }))));
  }

  /** Saves the website's address once the relay there has answered. */
  async setUrl(text) {
    const url = relayUrl(String(text || '').trim());
    await this.stop();
    try {
      const hello = await this.ask({ url, key: this.key }, 'hello').then((r) => r.json()).catch((e) => { throw badRequest(e.message); });
      if (hello?.glassine !== 'relay') throw badRequest(NOT_RELAY);
      putSetting(this.db, 'relay_url', url);
      this.boxes.clear();
      this.error = null;
      this.checked = new Date().toISOString();
    } finally { this.start(); }
  }

  start() { if (this.settings && !this.timer) this.loop(); }
  loop() {
    const turn = {};
    this.timer = turn;
    const go = async () => {
      if (this.timer !== turn) return;
      if (this.due()) await this.sync();
      if (this.timer === turn) { turn.id = setTimeout(go, TICK); turn.id.unref?.(); }
    };
    turn.id = setTimeout(go, 500);
    turn.id.unref?.();
  }
  due(now = Date.now()) {
    if (this.asked.filter((t) => now - t < WINDOW).length > ROOM) return false;
    const since = now - this.last;
    return since >= Math.min(FIRST * 2 ** this.quiet, IDLE) || (since >= CHANGED && this.changes !== this.count());
  }
  count() { return this.db.prepare('SELECT total_changes()').pluck().get(); }
  async stop() {
    clearTimeout(this.timer?.id);
    this.timer = null;
    await this.running;
  }

  async ask({ url, key }, what, query = {}, body) {
    if (Date.now() < this.busyUntil) throw new Error(BUSY);
    this.asked = [...this.asked.slice(-20), Date.now()];
    const post = ['put', 'delete', 'empty'].includes(what); // only GET and POST, as some websites block the rest
    let res;
    try {
      res = await fetch(`${url}?${new URLSearchParams({ do: what, ...query })}`, {
        method: post ? 'POST' : 'GET', body: body ?? (post ? '' : undefined), redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { 'x-glassine-key': key, 'user-agent': 'Glassine', ...(post && { 'content-type': 'application/octet-stream' }) },
      });
    } catch { throw new Error('The website didn\'t answer. Check the address and that you\'re online.'); }
    // The web host's own limit, so it comes without our header. Wait longer each time: 5, 10, then 15 minutes.
    if (res.status === 429 || res.status === 503) {
      const asked = Number(res.headers.get('retry-after')) || 0; // seconds; a date counts as not given
      this.busyUntil = Date.now() + Math.min(Math.max(asked, 300 * 2 ** this.strikes), 900) * 1000;
      this.strikes = Math.min(this.strikes + 1, 2);
      throw new Error(BUSY);
    }
    // Without this it's another page, such as the website's own "not found".
    if (res.headers.get('x-glassine') !== 'relay') throw new Error(NOT_RELAY);
    if (res.status === 401) throw new Error(`The ${FILE} on the website has a different key. Save the file from here and upload it again.`);
    if (res.status >= 400 && res.status !== 404) throw new Error((await res.json().catch(() => null))?.error || `The website answered with an error (${res.status}).`);
    this.strikes = 0;
    return res;
  }

  /** For the Sync button. Answers with how many changes and photos were new. */
  async syncNow() {
    if (!this.settings) throw new HttpError(409, 'Turn on cloud sync first');
    if (!this.db.prepare('SELECT 1 FROM sync_device').get()) throw new HttpError(409, 'Pair an iPhone first');
    await this.running; // one that has started may have looked too early
    if (this.asked.filter((t) => Date.now() - t < WINDOW).length >= MOST) throw new HttpError(429, 'That was a few syncs in a row. Try again in a minute or two.');
    const known = () => this.db.prepare('SELECT COUNT(*) FROM sync_op').pluck().get();
    const before = known();
    await this.sync();
    if (this.error) throw new HttpError(502, this.error);
    return known() - before;
  }

  /** One round for every paired phone. Never throws. */
  sync() {
    this.running ??= (async () => {
      const relay = this.settings;
      if (!relay) return;
      this.last = Date.now();
      this.quiet++;
      try {
        for (const d of this.db.prepare('SELECT * FROM sync_device').all()) await this.syncPhone(relay, d);
        this.error = null;
        this.checked = new Date().toISOString();
      } catch (e) { this.error = e.message; }
      this.changes = this.count();
    })().finally(() => { this.running = null; });
    return this.running;
  }

  async syncPhone(relay, device) {
    const { db } = this;
    const hash = device.token_hash, id = boxId(hash);
    let box = this.boxes.get(device.id);
    if (!box) this.boxes.set(device.id, box = { tag: '', cleared: new Set(), answers: { re: null, results: [], photos: [] }, sent: null });

    const res = await this.ask(relay, 'get', { box: id, file: 'phone', seen: box.tag });
    if (res.status === 200) {
      this.quiet = 0;
      const sealed = Buffer.from(await res.arrayBuffer());
      let msg = null;
      try { msg = JSON.parse(open(hash, 'phone', sealed)); } catch { this.app.log.warn('Unreadable message on the relay'); }
      if (msg) {
        const results = await applyOps(this.app, db, msg.ops || []);
        const photos = [];
        const left = { n: PHOTOS };
        for (const p of msg.photos || []) {
          const got = await this.photo(relay, hash, p, results, left);
          if (got) photos.push(got);
        }
        const done = photos.map((p) => `photo-${p.file}`).filter((f) => !box.cleared.has(f));
        if (done.length) await this.ask(relay, 'delete', { box: id, file: done.join(',') });
        for (const f of done) box.cleared.add(f);
        box.answers = { re: msg.id ?? null, results, photos };
        db.prepare('UPDATE sync_device SET last_seen = CURRENT_TIMESTAMP WHERE id = ?').run(device.id);
        // Photos still to collect: read the message again next time.
        box.tag = photos.length === (msg.photos || []).length ? res.headers.get('x-glassine-tag') : '';
      } else box.tag = res.headers.get('x-glassine-tag');
    }

    if (res.status === 404 && box.tag) Object.assign(box, { tag: '', sent: null, changes: null }); // the website lost its files

    const changes = this.count();
    if (res.status !== 200 && box.changes === changes) return; // nothing new on either side
    const { at: now, ...state } = phoneState(db);
    const body = JSON.stringify({ ...box.answers, state: { ...state, relay } });
    const print = crypto.createHash('sha256').update(body).digest('hex');
    if (print !== box.sent) {
      await this.ask(relay, 'put', { box: id, file: 'computer' }, seal(hash, 'computer', Buffer.from(JSON.stringify({ at: now, ...JSON.parse(body) }))));
      box.sent = print;
    }
    box.changes = changes;
  }

  /** Collects one reference photo. Nothing is returned while it's still on its way, or for a later round. */
  async photo(relay, hash, { client_id, file }, results, left) {
    const { db } = this;
    if (!/^[0-9a-f]{32}\.jpg$/.test(file || '')) return { file, ok: false, error: 'Unknown photo' };
    const name = `photo-${file}`, where = { box: boxId(hash), file: name };
    if (!db.prepare('SELECT 1 FROM sync_op WHERE id = ?').get(name)) {
      if (left.n-- <= 0) return null;
      const res = await this.ask(relay, 'get', where);
      if (res.status === 404) return null;
      // The frame may have been known here under another id.
      const cid = results.findLast((r) => r.sent_as === client_id)?.client_id ?? client_id;
      try { await savePhoto(db, this.config, cid, open(hash, name, Buffer.from(await res.arrayBuffer()))); } catch (e) {
        return { file, ok: false, error: e.statusCode ? e.message : 'That photo can\'t be read' };
      }
      db.prepare('INSERT INTO sync_op (id) VALUES (?)').run(name);
    }
    return { file, ok: true };
  }

  /** Empties the box of a phone that's no longer paired. */
  async forget(device) {
    this.boxes.delete(device.id);
    if (this.settings) await this.ask(this.settings, 'empty', { box: boxId(device.token_hash) }).catch(() => {});
  }
}
