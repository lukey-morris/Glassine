// Sync: every device keeps the whole log, and they keep in step through iCloud, the user's own website, or both
// (docs/sync.md). Each device leaves one file with everything it knows, and reads the others'. Off unless it's turned on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { badRequest, HttpError } from '../util.js';
import { getSetting, putSetting } from '../routes/settings.js';
import { boxId, open, seal } from './box.js';
import { SharedLog } from './log.js';
import { photoFile } from './photos.js';
import { relayUrl } from './relay.js';
import { photoName, Shared } from './shared.js';

const NOTICE = 2000; // how often to look for changes made here, so they get the time they were made
const FOLDER = 10000;
const SOON = 20000, FIRST = 60000, IDLE = 300000; // the website: after a change here, after news, and slowing down to
const WINDOW = 180000, MOST = 8; // web hosts can block an address that asks about ten times in three minutes
const PHOTOS = 3; // each way in one round on the website
const INVITED = 86400000; // how long a code can be used
const DAY = 86400000;
const PHOTO = /^[0-9a-f]{32}\.jpg$/;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const jpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

/** Where iCloud keeps Glassine's folder on a Mac. */
const icloudFolder = () => path.join(os.homedir(), 'Library/Mobile Documents/iCloud~com~lukeymorris~glassine/Documents');

export class Group {
  constructor(app, { db, config, relay }) {
    Object.assign(this, { app, db, config, relay, shared: new Shared(db) });
    this.folder = config.icloudDir ?? (process.platform === 'darwin' ? icloudFolder() : null);
    this.reset();
  }
  reset() { Object.assign(this, { others: new Map(), put: {}, error: null, checked: null, news: 0, quiet: 0, last: 0, count: null, dirty: false, holds: [], left: new Set(), looks: 0 }); }

  // MARK: Settings

  get icloud() { return getSetting(this.db, 'group_icloud') === '1'; }
  get web() { return JSON.parse(getSetting(this.db, 'group_web') || 'null'); } // { url, key, secret }
  get on() { return this.icloud || !!this.web; }
  get website() { return getSetting(this.db, 'relay_url') || null; }
  get invites() { return JSON.parse(getSetting(this.db, 'group_invites') || '[]').filter((i) => Date.now() - i.at < INVITED); }
  set invites(list) { putSetting(this.db, 'group_invites', JSON.stringify(list)); }
  get name() {
    if (process.platform === 'darwin') { try { this.called ??= execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim(); } catch { /* use the host name */ } }
    return this.called || os.hostname().replace(/\.(local|lan|home)$/, '') || 'Computer';
  }
  /** There's an iCloud Drive on this computer. */
  get hasIcloud() { return !!this.folder && fs.existsSync(path.dirname(path.dirname(this.folder))); }

  status() {
    const s = { on: this.on, icloud: this.icloud, icloud_available: this.hasIcloud, web: this.web?.url ?? null, website: this.website, error: this.error, checked_at: this.checked, news: this.news, devices: [], check: [] };
    if (!this.on) return s;
    const log = this.shared.open(this.name);
    s.devices = Object.entries(log.devices).filter(([, d]) => !this.gone(d))
      .map(([id, d]) => ({ id, name: d.name, me: id === log.device, seen_at: this.others.get(id)?.at ?? null })).sort((a, b) => b.me - a.me || String(a.name).localeCompare(String(b.name)));
    s.check = this.toCheck();
    return s;
  }
  gone(d) { return (d.left || 0) >= (d.added || 0); }
  /** Rolls with frames that were renumbered, for the user to look at. */
  toCheck() {
    const local = this.db.prepare("SELECT r.id, r.code, u.uid FROM film_roll r JOIN sync_uid u ON u.type = 'roll' AND u.local = r.id").all();
    const { log } = this.shared;
    return local.filter((r) => log.items.get(r.uid)?.f.check?.[0]).map((r) => ({ id: r.id, code: r.code, frames: log.items.get(r.uid).f.check[0].split(',').map(Number) }));
  }
  checkedRoll(id) {
    const { log } = this.shared, uid = this.db.prepare("SELECT uid FROM sync_uid WHERE type = 'roll' AND local = ?").pluck().get(id);
    if (!log?.items.get(uid)?.f.check?.[0]) return;
    log.set(uid, 'roll', { check: null }, log.stamp());
    this.shared.save();
    this.dirty = true;
  }

  // MARK: Turning it on and off

  /** What's there already, to show before joining. Changes nothing. */
  async look({ link, icloud }) {
    const files = link ? await this.readWeb(this.link(link)) : icloud ? (await this.readFolder(true)).map((o) => o.file) : [];
    const log = new SharedLog('look');
    for (const f of files) log.join(f);
    const count = (items) => { const n = { rolls: 0, shots: 0 }; for (const { t } of items) { if (t === 'roll') n.rolls++; if (t === 'frame') n.shots++; } return n; };
    const c = (sql) => this.db.prepare(sql).pluck().get();
    return {
      devices: Object.values(log.devices).filter((d) => !this.gone(d)).map((d) => d.name),
      there: count(log.view().items.values()), here: { rolls: c('SELECT COUNT(*) FROM film_roll'), shots: c('SELECT COUNT(*) FROM frame') },
    };
  }

  /** The code another device shows, read. */
  link(text) {
    let u;
    try { u = new URL(String(text).trim()); } catch { throw badRequest('That isn\'t a Glassine sync code'); }
    const q = Object.fromEntries(u.searchParams);
    if (u.protocol !== 'glassine:' || u.host !== 'share' || q.v !== '1' || !/^[0-9a-f]{32,64}$/.test(q.k || '') || !/^[0-9a-f]{64}$/.test(q.s || '') || ![q.f, q.d].every((i) => /^[0-9a-f]{32}$/.test(i || ''))) throw badRequest('That isn\'t a Glassine sync code');
    return { url: relayUrl(q.u || ''), key: q.k, secret: q.s, from: q.f, door: q.d };
  }
  /** Works once, for a day. The device that uses it leaves its first file behind this door. */
  async invite() {
    const { web } = this;
    if (!web) throw new HttpError(409, 'Turn on Sync through your website first');
    await this.leave(true); // what the code leads to has to be there
    if (this.error) throw new HttpError(502, this.error);
    const door = crypto.randomBytes(16).toString('hex');
    this.invites = [...this.invites, { door, at: Date.now() }].slice(-5);
    const q = new URLSearchParams({ v: 1, u: web.url, k: web.key, s: web.secret, f: this.shared.log.device, d: door });
    return { url: `glassine://share?${q}` };
  }

  async turnOn({ icloud, web, link }) {
    if (icloud && !this.hasIcloud) throw badRequest('iCloud Drive isn\'t turned on on this computer');
    // Only the iPhone and iPad app can make the folder. It gets here by itself after that.
    if (icloud && !await fsp.stat(path.dirname(this.folder)).then(() => true, (e) => e.code !== 'ENOENT')) throw new HttpError(409, 'Turn on iCloud in Glassine on your iPhone or iPad first. A minute later you can turn it on here.');
    let to = null, files = [];
    if (link) {
      const { from, door, ...rest } = this.link(link);
      to = rest;
      if (this.web && this.web.secret !== to.secret) throw new HttpError(409, 'This computer already syncs through a website. Turn that off first.');
      files = await this.readWeb({ ...to, from }); // before anything changes, so a code that doesn't work leaves nothing behind
      if (!files.length) throw new HttpError(409, 'The other device hasn\'t left its log there yet. Open Glassine on it and try again.');
      this.door = door;
    } else if (web && !this.web) {
      const url = this.website;
      if (!url) throw new HttpError(409, 'Connect your website first');
      to = { url, key: this.relay.key, secret: crypto.randomBytes(32).toString('hex') };
    }
    await this.stop();
    if (!this.on) {
      if (this.db.file !== ':memory:') this.app.backups.create('manual'); // from just before
      this.reset();
    }
    if (icloud) putSetting(this.db, 'group_icloud', '1');
    if (to) putSetting(this.db, 'group_web', JSON.stringify(to));
    const log = this.shared.open(this.name);
    this.shared.rejoin();
    this.present(log);
    this.shared.note();
    this.shared.save();
    for (const file of files) this.take({ file });
    this.start();
    await this.round(true);
    if (this.door && this.web) await this.sendWeb(this.door).then(() => { this.door = null; }, (e) => { this.error = e.message; });
    return this.status();
  }
  /** Tells the others this device is here, and whether it reads the website. */
  present(log) {
    const old = log.devices[log.device] ?? {}, pair = this.app.phone?.identity?.fingerprint, now = { name: this.name, ...(this.web && { web: 1 }), ...(pair && { pair }) };
    if (!this.gone(old) && old.added && old.name === now.name && !!old.web === !!now.web && old.pair === now.pair) return;
    log.devices[log.device] = { ...now, added: Math.max(Date.now(), (old.left || 0) + 1, (old.added || 0) + 1) };
  }
  /** Turns off one way, or both. The log stays on every device. */
  async turnOff({ icloud = true, web = true } = {}) {
    await this.stop();
    const all = (icloud || !this.icloud) && (web || !this.web);
    if (this.on) {
      const log = this.shared.open(this.name), d = log.devices[log.device] ?? {};
      const after = Math.max(Date.now(), (d.added || 0) + 1);
      log.devices[log.device] = all ? { ...d, left: after } : { name: this.name, added: after, ...(!web && { web: 1 }) };
      this.shared.save();
      this.dirty = true;
      await this.leave(true).catch(() => {});
      // Its photos and anything it hasn't collected.
      if (web && this.web && this.left.size) await this.ask('delete', log.device, { file: [...this.left].map((p) => `photo-${p}`).join(',') }).catch(() => {});
    }
    if (icloud) putSetting(this.db, 'group_icloud', '0');
    if (web) { putSetting(this.db, 'group_web', 'null'); this.invites = []; }
    this.reset();
    if (this.on) { this.start(); await this.round(true); } else this.shared.log = null;
    return this.status();
  }
  /** For a device that's lost or not used any more. It turns its own Sync off when it hears. */
  remove(id) {
    const log = this.shared.open(this.name), d = log.devices[id];
    if (!d || id === log.device) throw badRequest('That device isn\'t syncing');
    log.devices[id] = { ...d, left: Math.max(Date.now(), (d.added || 0) + 1) };
    this.shared.save();
    this.dirty = true;
  }

  // MARK: Running

  start() {
    if (this.timer || !this.on) return;
    const turn = {};
    this.timer = turn;
    let folder = 0;
    const go = async () => {
      if (this.timer !== turn) return;
      try {
        this.notice();
        if (this.icloud && (this.dirty || Date.now() - folder >= FOLDER)) { folder = Date.now(); await this.round(false); }
        if (this.web && this.due()) await this.round(true);
      } catch (e) { this.app.log.error(e); }
      if (this.timer === turn) { turn.id = setTimeout(go, NOTICE); turn.id.unref?.(); }
    };
    turn.id = setTimeout(go, 500);
    turn.id.unref?.();
  }
  async stop() {
    clearTimeout(this.timer?.id);
    this.timer = null;
    await this.running;
  }
  changes() { return this.db.prepare('SELECT total_changes()').pluck().get(); }
  /** Writes down what was changed here. */
  notice() {
    const log = this.shared.open(this.name);
    if (this.changes() === this.count) return;
    if (this.shared.note()) this.dirty = true;
    this.present(log);
    this.count = this.changes();
  }
  recent(now = Date.now()) { return this.relay.asked.filter((t) => now - t < WINDOW).length; }
  due(now = Date.now()) {
    const since = now - this.last;
    if (this.recent(now) + this.peers().length + 1 > MOST && this.recent(now)) return false;
    // Someone may be waiting for their code to work.
    const inviting = this.invites.some((i) => now - i.at < 600000);
    return since >= (inviting ? SOON * 1.5 : Math.min(FIRST * 2 ** this.quiet, IDLE)) || (since >= SOON && this.unsent('web'));
  }

  /** Collects what others left, and leaves what's here. Never throws. */
  async round(website) {
    const before = this.running;
    const mine = this.running = (async () => {
      await before;
      if (!this.on) return;
      const wrong = [];
      const attempt = async (what) => { try { await what(); } catch (e) { wrong.push(e.message); } };
      this.notice();
      const files = [];
      if (this.icloud) await attempt(async () => { files.push(...await this.readFolder()); });
      if (this.web && website) {
        this.last = Date.now();
        this.quiet++;
        await attempt(async () => { files.push(...await this.collect()); });
      }
      for (const o of files) await attempt(async () => this.take(o));
      const log = this.shared.open(this.name), me = log.devices[log.device]; // opened again when a file couldn't be taken in
      if (me && this.gone(me)) { // removed on another device
        putSetting(this.db, 'group_icloud', '0');
        putSetting(this.db, 'group_web', 'null');
        this.timer = null;
        this.reset();
        this.shared.log = null;
        return;
      }
      await attempt(() => this.leave(website));
      if (this.icloud) await attempt(() => this.folderPhotos());
      if (this.web && website) await attempt(() => this.webPhotos());
      this.error = wrong[0] ?? null;
      if (!wrong.length) this.checked = new Date().toISOString();
    })().finally(() => { if (this.running === mine) this.running = null; });
    return mine;
  }
  take({ file, ...seen }) {
    const known = this.others.get(file.device);
    if (this.shared.take([file])) { this.news++; this.dirty = true; this.quiet = 0; }
    this.shared.save(); // devices too
    this.count = this.changes();
    this.others.set(file.device, { ...known, ...seen, at: file.at, photos: file.photos ?? [], up: file.up ?? [] });
  }

  // MARK: This device's file

  file() {
    this.holds = this.photos().filter((p) => p.here).map((p) => p.name).sort();
    return { ...this.shared.log.json(), photos: this.holds, up: [...this.left].sort() };
  }
  print({ at: _at, ...f }) { return sha256(JSON.stringify(f)); }
  unsent(way) { return this.dirty || this.put[way] === undefined || this.put[way] === null; }
  /** Leaves this device's file wherever it isn't the newest. */
  async leave(website) {
    const log = this.shared.open(this.name);
    const f = this.file(), print = this.print(f);
    if (this.icloud && this.put.icloud !== print) {
      const dir = path.join(this.folder, 'Sync'), to = path.join(dir, `${log.device}.glassine`), tmp = path.join(dir, `.${log.device}.tmp`);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(tmp, SharedLog.pack(f));
      await fsp.rename(tmp, to); // whole, or not at all
      this.put.icloud = print;
    }
    if (this.web && website && this.put.web !== print) {
      await this.sendWeb(log.device, f);
      this.put.web = print;
    }
    this.dirty = !!this.web && this.put.web !== print;
  }

  /** Reference photos the log mentions, and whether they're here. */
  photos() {
    return this.db.prepare('SELECT client_id, photo FROM frame WHERE photo IS NOT NULL').all()
      .map((r) => ({ uid: r.client_id, name: photoName(r.photo), path: photoFile(this.config, r.photo) })).filter((p) => PHOTO.test(p.name)).map((p) => ({ ...p, here: fs.existsSync(p.path) }));
  }
  async keep(p, data) {
    if (!jpeg(data)) return;
    await fsp.mkdir(path.dirname(p.path), { recursive: true });
    await fsp.writeFile(`${p.path}.tmp`, data);
    await fsp.rename(`${p.path}.tmp`, p.path);
    this.news++;
  }

  // MARK: iCloud

  /** Files that others changed. `all` reads every one again. */
  async readFolder(all = false) {
    const dir = path.join(this.folder, 'Sync'), out = [];
    const names = await fsp.readdir(dir).catch((e) => { if (e.code === 'ENOENT') return []; throw new Error(e.code === 'EPERM' || e.code === 'EACCES' ? 'Glassine isn\'t allowed to read its iCloud folder. Allow it in System Settings, Privacy & Security, Files and Folders.' : `Glassine couldn't read its iCloud folder. (${e.message})`); });
    for (const n of names) {
      const id = n.match(/^\.?([0-9a-f]{32})\.glassine(\.icloud)?$/)?.[1];
      if (!id || (!all && id === this.shared.log.device)) continue;
      const at = path.join(dir, `${id}.glassine`); // reading it also brings back one that iCloud has put away
      try {
        const st = await fsp.stat(at), mark = `${st.mtimeMs} ${st.size}`;
        if (!all && this.others.get(id)?.mark === mark) continue;
        const file = SharedLog.unpack(await fsp.readFile(at));
        if (file.device === id) out.push({ file, mark });
      } catch (e) { this.app.log.warn(`Not read from iCloud yet: ${e.message}`); } // half here, so next time
    }
    return out;
  }
  async folderPhotos() {
    const dir = path.join(this.folder, 'Photos');
    const there = new Set(await fsp.readdir(dir).catch(() => []));
    const all = this.photos(), named = new Set(all.map((p) => p.name));
    for (const p of all.filter((x) => x.here && !there.has(x.name)).slice(0, 20)) {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.copyFile(p.path, path.join(dir, `.${p.name}.tmp`));
      await fsp.rename(path.join(dir, `.${p.name}.tmp`), path.join(dir, p.name));
    }
    let got = 0;
    for (const p of all.filter((x) => !x.here && (there.has(x.name) || there.has(`.${x.name}.icloud`))).slice(0, 20)) {
      await this.keep(p, await fsp.readFile(path.join(dir, p.name)));
      got++;
    }
    // Of shots that are gone. Not at once, as a photo can arrive before its shot.
    for (const n of there) if (PHOTO.test(n) && !named.has(n) && Date.now() - (await fsp.stat(path.join(dir, n))).mtimeMs > 7 * DAY) await fsp.rm(path.join(dir, n), { force: true });
    if (got) this.dirty = true;
  }

  // MARK: The website

  /** Each device has a box of its own, which only those with the secret can name or open. */
  static token(secret, device) { return sha256(`${secret}:${device}`); }
  ask(what, device, query = {}, body = undefined, web = this.web) { return this.relay.ask(web, what, { box: boxId(Group.token(web.secret, device)), ...query }, body); }
  async sendWeb(device, f = this.file()) {
    await this.ask('put', device, { file: 'computer' }, seal(Group.token(this.web.secret, device), 'computer', SharedLog.pack(f)));
  }
  /** A device's file, or null when there's nothing new. */
  async fetch(device, seen = '', web = this.web) {
    const res = await this.ask('get', device, { file: 'computer', seen }, undefined, web);
    if (res.status !== 200) return null;
    const sealed = Buffer.from(await res.arrayBuffer());
    try { return { file: SharedLog.unpack(open(Group.token(web.secret, device), 'computer', sealed)), tag: res.headers.get('x-glassine-tag') }; } catch { throw new Error('What another device left on your website can\'t be read. Update Glassine on every device.'); }
  }
  /** The others on the website. */
  peers(log = this.shared.open(this.name)) { return Object.entries(log.devices).filter(([id, d]) => id !== log.device && d.web && !this.gone(d)).map(([id]) => id); }
  async collect() {
    const out = [];
    for (const id of this.peers()) {
      const got = await this.fetch(id, this.others.get(id)?.tag);
      if (got) out.push(got);
    }
    for (const i of this.invites) {
      const got = await this.fetch(i.door);
      if (!got) continue;
      out.push(got);
      this.invites = this.invites.filter((x) => x.door !== i.door);
      await this.ask('empty', i.door);
    }
    return out;
  }
  /** Everyone's files, starting from the device that showed the code. */
  async readWeb(web) {
    const log = new SharedLog('look'), files = [], asked = new Set();
    for (let next = [web.from]; next.length; next = this.peers(log).filter((id) => !asked.has(id))) {
      for (const id of next) {
        asked.add(id);
        const got = await this.fetch(id, '', web);
        if (got) { files.push(got.file); log.join(got.file); }
      }
    }
    return files;
  }
  /** Photos aren't kept on the website: whoever took one leaves it until the others have it. */
  async webPhotos() {
    const { log } = this.shared, peers = this.peers();
    const all = this.photos();
    let n = PHOTOS;
    for (const p of all.filter((x) => !x.here)) {
      const from = peers.find((id) => this.others.get(id)?.up.includes(p.name));
      if (!from) continue;
      if (n-- <= 0) break;
      const res = await this.ask('get', from, { file: `photo-${p.name}` });
      if (res.status !== 200) continue;
      await this.keep(p, open(Group.token(this.web.secret, from), `photo-${p.name}`, Buffer.from(await res.arrayBuffer())));
      this.dirty = true;
    }
    n = PHOTOS;
    const lacking = (name) => peers.some((id) => this.others.has(id) && !this.others.get(id).photos.includes(name));
    const old = getSetting(this.db, 'group_left');
    if (!this.left.size && old) this.left = new Set(JSON.parse(old));
    const before = [...this.left].join();
    for (const p of all.filter((x) => x.here && !this.left.has(x.name) && lacking(x.name))) {
      // The device that took it sends it, or the first that has it when that one is gone.
      const by = log.items.get(p.uid)?.f.photo?.[2], has = (id) => id === log.device || (peers.includes(id) && this.others.get(id)?.photos.includes(p.name));
      if ((has(by) ? by : [log.device, ...peers.filter(has)].sort()[0]) !== log.device) continue;
      if (n-- <= 0) { this.dirty = true; break; }
      await this.ask('put', log.device, { file: `photo-${p.name}` }, seal(Group.token(this.web.secret, log.device), `photo-${p.name}`, await fsp.readFile(p.path)));
      this.left.add(p.name);
    }
    const named = new Set(all.map((p) => p.name)), done = [...this.left].filter((p) => !named.has(p) || !lacking(p));
    if (done.length) {
      await this.ask('delete', log.device, { file: done.slice(0, 40).map((p) => `photo-${p}`).join(',') });
      for (const p of done.slice(0, 40)) this.left.delete(p);
    }
    if ([...this.left].join() !== before) { putSetting(this.db, 'group_left', JSON.stringify([...this.left])); this.dirty = true; }
  }

  /** For the Sync button. Answers with whether anything was new. */
  async syncNow() {
    if (!this.on) throw new HttpError(409, 'Turn on Sync first');
    if (this.web && this.recent() >= MOST) throw new HttpError(429, 'That was a few syncs in a row. Try again in a minute or two.');
    const before = this.news;
    await this.round(true);
    if (this.error) throw new HttpError(502, this.error);
    return this.news > before;
  }
}
