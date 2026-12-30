// Writes scripts/sync-cases.json: logs from three made-up devices, and what joining them has to give.
// The iPhone and Android tests read it, so all three apps agree. Run it again after changing server/src/sync/log.js.
import fs from 'node:fs';
import { SharedLog } from '../server/src/sync/log.js';

const T = 1798667194000;
let seed = 11;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const plain = (view) => ({ items: Object.fromEntries(view.items), into: Object.fromEntries(view.into), settled: Object.fromEntries(view.settled) });
const cases = [];
for (let round = 0; round < 24; round++) {
  const ds = ['a', 'b', 'c'].map((n) => ({ log: new SharedLog(n, n), lib: new Map() }));
  const put = (d, uid, t, f, at) => { d.lib.set(uid, { t, f: { ...d.lib.get(uid)?.f, ...f } }); d.log.note(d.lib, [], at); };
  const drop = (d, uids, at) => { for (const u of uids) d.lib.delete(u); d.log.note(d.lib, uids, at); };
  const join = (d, o, at) => { d.log.join(o.log.json(T)); d.lib = structuredClone(d.log.view().items); d.log.note(d.lib, [], at); };
  for (const [i, d] of ds.entries()) {
    put(d, 'stock:ilford hp5 plus', 'stock', { manufacturer: 'Ilford', name: 'HP5 Plus', box_iso: 400 }, T);
    put(d, `lens${i}`, 'lens', { name: 'Summicron 50', max_aperture: 2, ...(i === round % 4 && { serial: 'S1' }) }, T);
    put(d, `cam${i}`, 'camera', { name: i === 1 ? ' leica m4' : 'Leica M4', format: '35mm', default_lens: `lens${i}`, ...(round % 3 === 0 && { backs: 1 }) }, T + i);
  }
  for (let i = 0; i < 34; i++) {
    const d = ds[rnd(3)], at = T + 1000 + i * 10 + rnd(300), of = (t) => [...d.lib].filter(([, x]) => x.t === t).map(([u]) => u), one = (l) => l[rnd(l.length)];
    const what = rnd(12), rolls = of('roll'), frames = of('frame');
    if (what < 4 && rolls.length) put(d, `f${i}`, 'frame', { roll: one(rolls), number: 1 + rnd(5), aperture: 5.6, ...(rnd(5) && { taken_at: `2026-12-30${rnd(2) ? 'T' : ' '}10:${10 + rnd(40)}:00` }) }, at);
    else if (what < 5 && frames.length) put(d, one(frames), 'frame', { aperture: 1 + rnd(9), notes: rnd(2) ? 'Café' : null }, at);
    else if (what < 6 && frames.length) drop(d, [one(frames)], at);
    else if (what < 7 && frames.length) put(d, `e${i}`, 'exposure', { frame: one(frames), shutter: '1/60' }, at);
    else if (what < 9) put(d, `r${i}`, 'roll', { stock: 'stock:ilford hp5 plus', status: 'loaded', format: '35mm', camera: one(of('camera')), code: `2026-00${1 + rnd(3)}`, ...(round % 3 === 0 && { back: 'AB'[rnd(2)] }) }, at);
    else if (what < 10 && rolls.length) { const r = one(rolls); drop(d, [r, ...frames.filter((u) => d.lib.get(u).f.roll === r)], at); }
    else if (what < 11 && rolls.length) put(d, one(rolls), 'roll', { status: 'exposed', camera: null, segments: `${one(of('camera'))}:1` }, at);
    else join(d, one(ds), at);
  }
  const all = new SharedLog('d', 'd');
  for (const d of ds) all.join(d.log.json(T));
  const view = all.view(), joined = all.json(T).items;
  // Then this device changes one thing, deletes one and adds one.
  const local = structuredClone(view.items), gone = [...local.keys()].filter((_, i) => i % 9 === 4);
  for (const u of gone) local.delete(u);
  for (const { t, f } of local.values()) if (t === 'frame') { f.notes = 'Changed'; break; }
  local.set('new', { t: 'camera', f: { name: 'Nikon FM2', format: '35mm', serial: null } });
  all.note(local, gone, T + 5000);
  cases.push({ logs: ds.map((d) => d.log.json(T)), joined, view: plain(view), change: { local: Object.fromEntries(local), gone, at: T + 5000 }, changed: all.json(T).items });
}
fs.writeFileSync(new URL('./sync-cases.json', import.meta.url), `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`);
