import { useEffect, useRef, useState } from 'react';
import { get, post } from '../api.js';
import { describeList, folderLink, go, scrollBack, toQuery } from '../router.js';
import { useLoad, Loading, StatusBadge, ExpiryBadge, PageHead, Empty, ErrorBox, Menu, Skeleton } from '../ui.jsx';
import { pic } from '../pictures.js';
import { LabelScanner } from '../QrScanner.jsx';
import { RollDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import Canister from '../canister.jsx';
import RollBoard from '../RollBoard.jsx';
import { NextStep } from '../next.jsx';
import { notify } from '../toast.jsx';
import ImportDialog from './Import.jsx';
import BulkImport from './BulkImport.jsx';
import Folders, { FolderPage, SyncReport } from './Folders.jsx';
import { STATUSES, STATUS_LABEL, TYPE_LABEL, formatLabel, stockName, money, day, dateTime, plural } from '../format.js';

const VIEWS = [['list', 'List'], ['covers', 'Covers'], ['table', 'Light table'], ['folders', 'Folders']];
const desktop = !!window.glassine?.desktop;

export default function Rolls({ query }) {
  const files = useFolders();
  // Everything but status is filtered on the server, so each status can show its count.
  const qs = new URLSearchParams(['stock', 'camera', 'year', 'type'].filter((k) => query[k]).map((k) => [k, query[k]])).toString();
  const rolls = useLoad(() => get('/api/rolls' + (qs ? '?' + qs : '')), [qs]);
  const stocks = useLoad(() => get('/api/stocks'));
  const cameras = useLoad(() => get('/api/cameras'));
  const years = useLoad(() => get('/api/rolls/years'));
  const setQ = (o) => {
    const next = new URLSearchParams(Object.entries({ ...query, ...o }).filter(([, x]) => x));
    location.hash = '/rolls' + (next.toString() ? '?' + next : '');
  };
  const sort = Object.hasOwn(SORT, query.sort) ? query.sort : '', desc = query.dir === 'desc';
  // Up, down, then back to the usual order.
  const sortBy = (k) => setQ(sort !== k ? { sort: k, dir: '' } : desc ? { sort: '', dir: '' } : { sort: k, dir: 'desc' });
  const th = (k, label, cls) => (
    <th className={cls} aria-sort={sort === k ? (desc ? 'descending' : 'ascending') : undefined}>
      <button className="th-sort" onClick={() => sortBy(k)}>{label}<Icon name="down" size={16} /></button>
    </th>
  );
  const sel = (k, label, opts) => (
    <select className={`pill-select ${query[k] ? 'set' : ''}`} aria-label={label} value={query[k] || ''} onChange={(e) => setQ({ [k]: e.target.value })}>
      <option value="">{label}</option>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const status = STATUSES.includes(query.status) ? query.status : '';
  const is = (s) => (r) => (s ? r.status === s : r.status !== 'in_stock');
  const count = (s) => rolls.data?.filter(is(s)).length ?? 0;
  const chips = ['', ...STATUSES.slice(1), 'in_stock'].filter((s) => s === '' || s === status || count(s));
  const named = (all, id, name) => { const x = all.data?.find((o) => String(o.id) === id); return x && name(x); };
  const label = [status && STATUS_LABEL[status], query.stock && named(stocks, query.stock, (s) => `${s.manufacturer} ${s.name}`), query.camera && named(cameras, query.camera, (c) => c.name), query.year, TYPE_LABEL[query.type]].filter(Boolean).join(', ');
  useEffect(() => { describeList(label); }, [label]);
  const [saved, setSaved] = useState(() => localStorage.getItem('rollsView'));
  const view = [query.view, saved, 'list'].find((v) => VIEWS.some(([k]) => k === v)); // a link can ask for one
  const show = (v) => { setSaved(v); localStorage.setItem('rollsView', v); if (query.view) setQ({ view: '', path: '' }); };
  const [scanning, setScanning] = useState(false);
  const table = view === 'table';
  // Back from a roll: to where the list was, once it's there again.
  const scroll = useRef(null);
  scroll.current ??= scrollBack(query);
  useEffect(() => { if (rolls.data && scroll.current) { window.scrollTo(0, scroll.current); scroll.current = 0; } }, [rolls.data]);
  if (query.path != null) {
    return (
      <div className="page" {...files.drop}>
        {files.lib ? <FolderPage key={query.path} path={query.path} lib={files.lib} notes={files.notes} onRename={files.rename} onAdd={files.add} /> : files.error ? <ErrorBox error={files.error} /> : <Skeleton />}
        {files.dialogs}
      </div>
    );
  }
  const { lib } = files;
  return (
    <div className="page" {...files.drop}>
      <PageHead title="Rolls" sub={rolls.data ? [`${count('')} shot`, `${count('in_stock')} in stock`, lib?.tree.total && plural(lib.tree.total, 'photo')].filter(Boolean).join(', ') : ' '}>
        <div className="seg" role="group" aria-label="View">
          {VIEWS.map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} aria-pressed={view === k} onClick={() => show(k)}>{l}</button>)}
        </div>
        <button onClick={files.sync} disabled={files.syncing} title={`Look through the photos folder for new, moved and missing images${lib ? `. Last synced ${dateTime(lib.synced_at).slice(11)}` : ''}`}>{files.syncing ? 'Syncing…' : 'Sync'}</button>
        <button className="primary" onClick={files.importScans}>Import scans</button>
        <Menu label="More for your rolls">
          {rolls.data?.some(is(status)) && <a className="btn" href={`/api/export/shots.csv?${toQuery({ ...query, status, sort: '', dir: '', view: '' })}`} download title="Every frame of the rolls shown, as a spreadsheet">Export CSV</a>}
          <button onClick={() => setScanning(true)}>Scan a label</button>
          <a className="btn" href="#/labels">Print sleeve labels</a>
        </Menu>
      </PageHead>
      {view !== 'folders' && (
        <div className="row spread">
          <div className="chips" role="group" aria-label="Status">
            {!table && chips.map((s) => <button key={s} className={s === status ? 'on' : ''} aria-pressed={s === status} onClick={() => setQ({ status: s })}>{s ? STATUS_LABEL[s] : 'Shot'} <span>{count(s)}</span></button>)}
          </div>
          <div className="row" style={{ gap: 8 }}>
            {sel('stock', 'Film', (stocks.data || []).filter((s) => s.rolls || String(s.id) === query.stock).map((s) => [s.id, `${s.manufacturer} ${s.name}`]))}
            {sel('camera', 'Camera', (cameras.data || []).map((c) => [c.id, c.name]))}
            {sel('year', 'Year', (years.data || []).map((y) => [y, y]))}
            {sel('type', 'Type', Object.entries(TYPE_LABEL))}
          </div>
        </div>
      )}
      {files.notes}
      {view !== 'folders' && !files.notes && <Unfiled folders={lib?.unlinked || []} onShow={() => show('folders')} />}
      {view === 'folders' ? (lib ? <Folders lib={lib} onRename={files.rename} onAdd={files.add} onBulk={files.addAll} onImport={files.importScans} /> : files.error ? <ErrorBox error={files.error} /> : <Skeleton />) : (
      <Loading state={rolls}>
        {(all) => {
          if (table && all.some(is(''))) return <RollBoard rolls={all} onAll={(s) => { show('list'); setQ({ status: s }); }} />;
          const list = sorted(all.filter(is(status)), sort, desc);
          if (!list.length) {
            return <div className="card">{qs || status ? <Empty action={<button onClick={() => { location.hash = '/rolls'; }}>Clear filters</button>}>No rolls match these filters.</Empty>
              : <Empty action={<a className="btn primary" href="#/">Load a roll</a>}>Rolls show up here once you load them into a camera.</Empty>}</div>;
          }
          if (view === 'covers') return <div className="bed"><div className="covers">{list.map((r) => <Cover key={r.id} roll={r} />)}</div></div>;
          return (
            <section className="card table-wrap">
              <table>
                <thead><tr>{th('film', 'Film')}{th('camera', 'Camera', 'least')}{th('status', 'Status')}{th('frames', 'Frames', 'least')}{th('loaded', 'Loaded', 'less')}{th('cost', 'Per frame', 'less')}{th('next', 'Next step', 'end')}</tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className="click" onClick={() => { location.hash = `/rolls/${r.id}`; }}>
                      <td><div className="film-cell"><Canister film={r} format={r.format} />
                        <div><a href={`#/rolls/${r.id}`} onClick={(e) => e.stopPropagation()} style={{ textDecoration: 'none' }}><strong>{stockName(r)}</strong></a>
                          <span className="muted small">{[r.code, formatLabel(r.format)].filter(Boolean).join(', ')}</span></div>
                        {r.cover_scan_id && <img className="cover" loading="lazy" src={pic(r.cover_scan_id)} alt="" />}
                      </div></td>
                      <td className="least">{r.camera_names || r.camera_name}</td>
                      <td><StatusBadge status={r.status} />{['expired', 'expiring'].includes(r.expiry_state) && <div style={{ marginTop: 4 }}><ExpiryBadge state={r.expiry_state} date={r.expires_on} /></div>}</td>
                      <td className="num nowrap least">{frames(r)}{r.status === 'loaded' && r.log_mode !== 'roll_only' && r.exposures > 0 && <span className="mini" aria-hidden="true"><u style={{ left: `${Math.min(1, r.frame_count / r.exposures) * 100}%` }} /></span>}</td>
                      <td className="nowrap less" style={{ color: 'var(--mid)' }}>{r.status !== 'in_stock' && <RollDate roll={r} k="loaded_on">{day(r.loaded_on) || 'Add date'}</RollDate>}</td>
                      <td className="num less">{money(r.cost_per_frame_cents)}</td>
                      <td className="end"><NextStep roll={r} reload={rolls.reload} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        }}
      </Loading>
      )}
      {scanning && <LabelScanner onClose={() => setScanning(false)} />}
      {files.dialogs}
    </div>
  );
}

/** A roll by its best photo, or as its canister until it's scanned. */
function Cover({ roll: r }) {
  const can = <Canister film={r} format={r.format} size={r.cover_scan_id ? 40 : 112} />;
  const about = r.scan_count ? plural(r.scan_count, 'photo') : r.status === 'loaded' ? frames(r) : r.status === 'scanned' ? 'No scans added' : STATUS_LABEL[r.status];
  return (
    <a href={`#/rolls/${r.id}`}>
      <span className={`pic corners ${r.cover_scan_id ? '' : 'film'}`}>{r.cover_scan_id ? <img loading="lazy" src={pic(r.cover_scan_id)} alt="" /> : can}</span>
      <span className="cap">{r.cover_scan_id && can}<span><strong>{stockName(r)}</strong><span className="muted">{[r.code, about].filter(Boolean).join(', ')}</span></span></span>
    </a>
  );
}

/** Scans that aren't in a roll. Once hidden, it's back when there's a new folder. */
function Unfiled({ folders, onShow }) {
  const [seen, setSeen] = useState(() => { try { return JSON.parse(localStorage.getItem('unfiledSeen')) || []; } catch { return []; } });
  if (folders.every((f) => seen.includes(f.path))) return null;
  const hide = () => { const paths = folders.map((f) => f.path); setSeen(paths); localStorage.setItem('unfiledSeen', JSON.stringify(paths)); };
  return (
    <div className="unfiled row spread">
      <span>{folders.length === 1 ? "1 folder of scans isn't in a roll yet." : `${folders.length} folders of scans aren't in a roll yet.`}</span>
      <span className="row"><button onClick={onShow}>{folders.length === 1 ? 'Show it' : 'Show them'}</button><button className="icon-btn ghost" onClick={hide} aria-label="Hide this" title="Hide until there's another folder"><Icon name="x" /></button></span>
    </div>
  );
}

/** Folders to copy into: the ones that hold other folders, or nothing yet. */
const foldersOf = (node) => [...(node.path && !node.images ? [node.path] : []), ...node.dirs.flatMap(foldersOf)];

let told = null; // the last sync whose new scans the rolls have caught up with

/** The photos folder behind the rolls: syncing, importing and renaming, with the dialogs and messages they need. */
function useFolders() {
  const [lib, setLib] = useState(null);
  const [error, setError] = useState(null); // the photos folder can't be read; only Folders needs to say so
  const [failed, setFailed] = useState(null); // a Sync or Undo that was asked for
  const [syncing, setSyncing] = useState(false);
  const [report, setReport] = useState(null);
  const [importing, setImporting] = useState(null); // { source } | { inPlace }
  const [bulk, setBulk] = useState(null); // { source } or {} for the folders already here
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    let gone = false;
    const load = () => get('/api/library', { cache: false }).then((l) => {
      if (gone) return;
      setLib(l); setError(null);
      if (l.added.length && told !== l.synced_at) { told = l.synced_at; window.dispatchEvent(new Event('rolls-changed')); } // it found new scans, so the rolls have changed too
    }, (e) => { if (!gone) setError(e); });
    load();
    window.addEventListener('rolls-changed', load); // an import has finished in the background
    return () => { gone = true; window.removeEventListener('rolls-changed', load); };
  }, []);
  const sync = async () => {
    setSyncing(true); setFailed(null);
    try { const r = await post('/api/library/sync'); setLib(r); setError(null); setReport(r); window.dispatchEvent(new Event('rolls-changed')); }
    catch (e) { setFailed(e); }
    setSyncing(false);
  };
  /** Rename a folder on disk. Rejects with the reason if it can't be done. */
  const rename = async (from, name, undoing) => {
    const r = await post('/api/library/rename-folder', { path: from, name });
    if (r.to === r.from) return;
    setLib(r.library); setReport(null);
    // Stay where we were, inside the folder's new name.
    const at = new URLSearchParams(location.hash.split('?')[1]).get('path');
    if (location.hash.startsWith('#/rolls?') && at != null && (at === r.from || at.startsWith(r.from + '/'))) location.hash = folderLink(r.to + at.slice(r.from.length));
    const was = r.from.split('/').pop();
    notify(undoing ? `Named "${name}" again` : `Renamed to "${r.to.split('/').pop()}"`, undoing ? null : () => rename(r.to, was, true).catch(setFailed));
  };
  const changed = () => window.dispatchEvent(new Event('rolls-changed'));
  // Drop a lab's folder or .zip anywhere on the page to import it.
  const isFile = (e) => desktop && e.dataTransfer.types.includes('Files');
  const drop = {
    onDragOver: (e) => { if (isFile(e)) { e.preventDefault(); setDropping(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); },
    onDrop: (e) => {
      if (!isFile(e)) return;
      e.preventDefault(); setDropping(false);
      const f = e.dataTransfer.files[0], source = f && window.glassine?.pathForFile?.(f);
      if (source) setImporting({ source });
    },
  };
  return {
    lib, error, sync, syncing, rename, drop,
    importScans: () => setImporting({}), add: (inPlace) => setImporting({ inPlace }), addAll: () => setBulk({}),
    notes: (failed || report) && <>
      <ErrorBox error={failed} />
      {report && <SyncReport report={report} onClose={() => setReport(null)} onChanged={sync} />}
    </>,
    dialogs: <>
      {dropping && <div className="drop-hint">Drop a folder or .zip of scans to import it</div>}
      {importing && (
        <ImportDialog {...importing} onClose={() => setImporting(null)}
          onBulk={(source) => { setImporting(null); setBulk({ source }); }}
          onLater={(r) => { notify(`Imported to ${r.roll.code}`); changed(); }}
          onDone={(r) => { setImporting(null); changed(); go(`/rolls/${r.roll.id}`); }} />
      )}
      {bulk && <BulkImport source={bulk.source} folders={lib ? foldersOf(lib.tree) : []} onClose={() => setBulk(null)} />}
    </>,
  };
}

// What each heading sorts by. Status and next step follow a roll's life, not the alphabet.
const step = (r) => STATUSES.indexOf(r.status);
const SORT = {
  film: stockName, camera: (r) => r.camera_names || r.camera_name, status: step, frames: (r) => r.frame_count || r.scan_count || null,
  loaded: (r) => r.loaded_on, cost: (r) => r.cost_per_frame_cents, next: (r) => step(r) + (r.status === 'loaded' && !r.camera_id ? 0.5 : 0),
};
/** Rolls with nothing to sort by stay at the end, either way up. Equal ones keep the usual order. */
function sorted(list, by, desc) {
  const value = SORT[by];
  if (!value) return list;
  return [...list].sort((a, b) => {
    const x = value(a) ?? null, y = value(b) ?? null;
    if (x === null || y === null) return (x === null) - (y === null);
    return (typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) : x - y) * (desc ? -1 : 1);
  });
}

const frames = (r) => {
  if (r.log_mode === 'roll_only' && !r.frame_count) return r.scan_count ? `${r.scan_count} scans` : '';
  if (r.status === 'loaded') return `${r.frame_count} of ${r.exposures ?? '?'}`;
  return r.frame_count || (r.scan_count ? `${r.scan_count} scans` : '');
};
