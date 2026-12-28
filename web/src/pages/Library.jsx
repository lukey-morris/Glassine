import { useEffect, useMemo, useRef, useState } from 'react';
import { get, post, patch } from '../api.js';
import { useLoad, ErrorBox, Empty, Skeleton, PageHead } from '../ui.jsx';
import Editor from '../Editor.jsx';
import { editCount, picAt } from '../pictures.js';
import { notify } from '../toast.jsx';
import { dateTime, filedAt, month, plural, when, STATUS_LABEL } from '../format.js';
import { FrameDate } from '../EditDate.jsx';
import Icon from '../icons.jsx';
import ImportDialog from './Import.jsx';
import BulkImport from './BulkImport.jsx';
import { SavedLocation } from '../FrameLocation.jsx';
import PlaceInput from '../PlaceInput.jsx';
import GearPicker from '../picker.jsx';
import BulkEdit from '../BulkEdit.jsx';
import { Stars, FlagButtons, Pencil, ratingKey } from '../rating.jsx';
import Viewer from '../Viewer.jsx';
import Canister from '../canister.jsx';
import { dialogOpen } from '../motion.js';

const desktop = typeof window !== 'undefined' && !!window.glassine?.desktop;
const parentsOf = (p) => p.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'));

export default function Library({ query }) {
  const [lib, setLib] = useState(null);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [report, setReport] = useState(null);
  const [importing, setImporting] = useState(null); // { source } | { inPlace }
  const [bulk, setBulk] = useState(null); // { source } or {} for the folders already here
  const [dropping, setDropping] = useState(false);
  const current = query.path ?? null;

  useEffect(() => {
    const load = () => get('/api/library', { cache: false }).then(setLib, setError);
    load();
    window.addEventListener('rolls-changed', load); // an import has finished in the background
    return () => window.removeEventListener('rolls-changed', load);
  }, []);

  const sync = async () => {
    setSyncing(true); setError(null);
    try { const r = await post('/api/library/sync'); setLib(r); setReport(r); }
    catch (e) { setError(e); }
    setSyncing(false);
  };
  const open = (p) => { location.hash = `/library?path=${encodeURIComponent(p)}`; };

  /** Rename a folder on disk. Rejects with the reason if it can't be done. */
  const rename = async (from, name, undoing) => {
    const r = await post('/api/library/rename-folder', { path: from, name });
    if (r.to === r.from) return;
    setLib(r.library); setReport(null);
    // Stay where we were, inside the folder's new name.
    const at = new URLSearchParams(location.hash.split('?')[1]).get('path');
    if (location.hash.startsWith('#/library') && at != null && (at === r.from || at.startsWith(r.from + '/'))) open(r.to + at.slice(r.from.length));
    const was = r.from.split('/').pop();
    notify(undoing ? `Named "${name}" again` : `Renamed to "${r.to.split('/').pop()}"`, undoing ? null : () => rename(r.to, was, true).catch(setError));
  };

  // Drop a lab's folder or .zip anywhere on the page to import it.
  const onDrop = (e) => {
    e.preventDefault(); setDropping(false);
    const f = e.dataTransfer.files[0];
    const p = f && window.glassine?.pathForFile?.(f);
    if (p) setImporting({ source: p });
  };

  const actions = (
    <>
      <button onClick={sync} disabled={syncing} title={`Rescan the photos folder for new, moved and missing images${lib ? `. Last synced ${dateTime(lib.synced_at).slice(11)}` : ''}`}>
        {syncing ? 'Syncing…' : 'Sync'}
      </button>
      <button className="primary" onClick={() => setImporting({})}>Import scans</button>
    </>
  );
  const notes = (
    <>
      <ErrorBox error={error} />
      {report && <SyncReport report={report} onOpen={open} onClose={() => setReport(null)} onChanged={sync} />}
    </>
  );

  return (
    <div className="library" onDragOver={(e) => { if (desktop) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }} onDrop={onDrop}>
      {dropping && <div className="drop-hint">Drop a folder or .zip of scans to import it</div>}
      <PageHead title="Library" sub={lib ? `${plural(lib.tree.total, 'image')} in ${plural(Object.keys(lib.rolls).length, 'roll')}` : ' '}>{actions}</PageHead>
      {!lib && (
        <div className="lib-grid">
          <aside className="lib-tree">{!error && <Skeleton />}</aside>
          <section className="lib-main span">{error ? <ErrorBox error={error} /> : <Skeleton />}</section>
        </div>
      )}
      {lib && (
        <div className="lib-grid">
          <aside className="lib-tree" aria-label="Folders">
            <Tree node={lib.tree} rolls={lib.rolls} current={current ?? ''} onOpen={open} root />
          </aside>
          {current == null
            ? <Overview lib={lib} notes={notes} onOpen={open} onAdd={(p) => setImporting({ inPlace: p })} onImport={() => setImporting({})} onBulk={() => setBulk({})} />
            : <Folder key={current} path={current} lib={lib} notes={notes} onRename={(name) => rename(current, name)} onAdd={() => setImporting({ inPlace: current })} />}
        </div>
      )}
      {importing && (
        <ImportDialog {...importing} onClose={() => setImporting(null)}
          onBulk={(source) => { setImporting(null); setBulk({ source }); }}
          onLater={(r) => { notify(`Imported to ${r.roll.code}`); window.dispatchEvent(new Event('rolls-changed')); }}
          onDone={async (r) => { setImporting(null); setReport(null); setLib(await get('/api/library', { cache: false })); open(r.folder); }} />
      )}
      {bulk && <BulkImport source={bulk.source} folders={lib ? foldersOf(lib.tree) : []} onClose={() => setBulk(null)} />}
    </div>
  );
}

/** Folders to copy into: the ones that hold other folders, or nothing yet. */
const foldersOf = (node) => [...(node.path && !node.images ? [node.path] : []), ...node.dirs.flatMap(foldersOf)];

function SyncReport({ report, onOpen, onClose, onChanged }) {
  const [busy, setBusy] = useState(false);
  const added = report.added.reduce((n, a) => n + a.count, 0);
  const forget = async () => {
    setBusy(true);
    await post('/api/library/forget-missing', { scan_ids: report.missing.map((m) => m.scan_id) });
    setBusy(false); onChanged();
  };
  const nothing = !added && !report.missing.length && !report.missing_folders.length && !report.unlinked.length;
  return (
    <div className="card small sync-report" role="status">
      <div className="row spread"><strong>Sync finished</strong><button className="ghost icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
      {nothing && <div className="muted">Everything is up to date.</div>}
      {report.added.map((a) => (
        <div key={a.roll_id}>Added {a.count} new scan{a.count > 1 ? 's' : ''} to <a href={`#/rolls/${a.roll_id}`}>{a.code}</a>, matched to frames by position.</div>
      ))}
      {report.missing_folders.map((m) => (
        <div key={m.roll_id}>Folder for <a href={`#/rolls/${m.roll_id}?tab=scans`}>{m.code}</a> is gone: <span className="mono">{m.folder}</span></div>
      ))}
      {report.missing.length > 0 && (
        <div className="row">
          <span>{report.missing.length} catalogued file{report.missing.length > 1 ? 's are' : ' is'} no longer on disk.</span>
          <button className="danger" disabled={busy} onClick={forget} title="Removes them from Glassine only">Forget them</button>
        </div>
      )}
      {report.unlinked.length > 0 && (
        <div>Not in a roll yet: {report.unlinked.slice(0, 6).map((u, i) => (
          <span key={u.path}>{i ? ', ' : ''}<button className="linkish" onClick={() => onOpen(u.path)}>{u.path}</button> ({u.images})</span>
        ))}{report.unlinked.length > 6 ? ` and ${report.unlinked.length - 6} more` : ''}</div>
      )}
    </div>
  );
}

function Tree({ node, rolls, current, onOpen, root }) {
  const [open, setOpen] = useState(() => root || parentsOf(current).includes(node.path));
  useEffect(() => { if (parentsOf(current).includes(node.path)) setOpen(true); }, [current, node.path]);
  const roll = rolls[node.path];
  return (
    <div>
      <div className={`tree-row ${current === node.path ? 'on' : ''}`}>
        {node.dirs.length ? <button type="button" className="twisty" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${node.name}`} onClick={() => setOpen(!open)}><Icon name={open ? 'down' : 'right'} size={16} /></button> : <span className="twisty" />}
        <button type="button" className="name" title={roll ? `${node.path}\n${roll.code} ${roll.stock}` : node.path || node.name} onClick={() => onOpen(node.path)}><span>{node.name}</span></button>
        <span className="muted count">{node.total || ''}</span>
      </div>
      {open && node.dirs.length > 0 && (
        <div className="tree-kids">
          {node.dirs.map((d) => <Tree key={d.path} node={d} rolls={rolls} current={current} onOpen={onOpen} />)}
        </div>
      )}
    </div>
  );
}

function Overview({ lib, notes, onOpen, onAdd, onImport, onBulk }) {
  const rolls = Object.values(lib.rolls).sort((a, b) => String(b.code).localeCompare(String(a.code)));
  return (
    <section className="lib-main span">
      {notes}
      {lib.tree.total === 0 && <div className="card"><Empty icon="import" action={<button className="primary" onClick={onImport}>Import scans</button>}>No images in your photos folder yet. Bring in the scans a lab sent you, as a folder or a .zip.</Empty></div>}
      {lib.unlinked.length > 0 && (
        <div className="card stack">
          <div className="row spread"><h2>Folders not in a roll</h2>{lib.unlinked.length > 1 && <button className="primary" onClick={onBulk}>Add all {lib.unlinked.length} to rolls</button>}</div>
          <p className="muted small" style={{ margin: 0 }}>Add them to a roll so Glassine can tag the scans with the camera, lens and film.</p>
          {lib.unlinked.map((u) => (
            <div key={u.path} className="row spread">
              <button className="linkish mono" onClick={() => onOpen(u.path)}>{u.path}</button>
              <span className="row"><span className="muted small">{plural(u.images, 'image')}</span><button onClick={() => onAdd(u.path)}>Add to a roll</button></span>
            </div>
          ))}
        </div>
      )}
      {rolls.length > 0 && (
        <div className="bed"><div className="sheet">
          {rolls.map((r) => <RollTile key={r.id} roll={r} onOpen={onOpen} />)}
        </div></div>
      )}
    </section>
  );
}

function RollTile({ roll, onOpen }) {
  const folder = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(roll.folder), { cache: false }), [roll.folder]);
  const first = folder.data?.images[0];
  return (
    <figure>
      <button type="button" onClick={() => onOpen(roll.folder)} aria-label={`${roll.code} ${roll.stock}`}>{first ? <img loading="lazy" src={picAt(first.path)} alt="" /> : <div className="thumb-empty" />}</button>
      <figcaption className="film-name"><Canister film={roll.stock} size={44} /><span><strong>{roll.folder.split('/').pop()}</strong><br /><span className="small muted">{[roll.code, roll.stock].filter(Boolean).join(', ')}</span></span></figcaption>
    </figure>
  );
}

const flagged = (i, flag) => !flag || (flag === 'none' ? !i.scan?.flag : i.scan?.flag === Number(flag));

/** A folder's own name as the heading, which can be edited in place. */
function FolderName({ path, name, onRename }) {
  const [value, setValue] = useState(null); // null = not editing
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (value === null) {
    return (
      <div className="folder-name">
        <h2>{name}</h2>
        {path && <button type="button" className="icon-btn ghost" onClick={() => setValue(name)} aria-label="Rename folder" title="Rename folder"><Icon name="edit" size={18} /></button>}
      </div>
    );
  }
  const cancel = () => { setValue(null); setError(null); };
  const save = async (e) => {
    e.preventDefault();
    if (value.trim() === name) { cancel(); return; }
    setBusy(true); setError(null);
    try { await onRename(value.trim()); setValue(null); } catch (err) { setError(err); }
    setBusy(false);
  };
  return (
    <form className="folder-name editing" onSubmit={save}>
      <input aria-label="Folder name" autoFocus value={value} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && cancel()} />
      <button className="primary" disabled={busy || !value.trim()}>{busy ? 'Renaming…' : 'Rename'}</button>
      <button type="button" className="ghost" onClick={cancel}>Cancel</button>
      <div className="muted small">This renames the folder on your disk too. Its rolls and scans stay linked.</div>
      <ErrorBox error={error} />
    </form>
  );
}

function Folder({ path, lib, notes, onAdd, onRename }) {
  const state = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(path), { cache: false }), [path]);
  const [sel, setSel] = useState([]); // selected image paths
  const [anchor, setAnchor] = useState(null);
  const [loupe, setLoupe] = useState(null);
  const [editing, setEditing] = useState(null); // which of toEdit the Edit screen starts with
  const [size, setSize] = useState(() => Number(localStorage.getItem('libThumb') || 180));
  const data = state.data;
  const [filter, setFilter] = useState({ stars: 0, flag: '' });
  const [error, setError] = useState(null);
  const [writing, setWriting] = useState(null); // null | 'busy' | result text
  const all = data?.images || [];
  const images = useMemo(() => all.filter((i) => (i.scan?.rating || 0) >= filter.stars
    && flagged(i, filter.flag)), [all, filter]);
  const toEdit = useMemo(() => images.filter((i) => i.scan).map((i) => ({ id: i.scan.id, path: i.path, edit: i.scan.edit, title: i.scan.frame_number != null ? `Frame ${i.scan.frame_number}` : i.name })), [images]);
  const pending = all.filter((i) => i.scan?.rating_pending);

  /** Rate or flag images straight away; the screen updates first and the server follows. */
  const rate = async (paths, change) => {
    const ids = new Set(all.filter((i) => paths.includes(i.path) && i.scan?.frame_id).map((i) => i.scan.frame_id));
    if (!ids.size) return;
    const written = (s) => `${s.rating ?? ''},${s.flag ?? ''}` === (s.rating_written ?? ',');
    state.setData((d) => ({ ...d, images: d.images.map((i) => {
      if (!ids.has(i.scan?.frame_id)) return i;
      const scan = { ...i.scan, ...change };
      return { ...i, scan: { ...scan, rating_pending: !written(scan) } };
    }) }));
    setWriting(null); setError(null);
    try { await post('/api/frames/bulk', { frame_ids: [...ids], set: change }); } catch (e) { setError(e); state.reload(); }
  };
  const writeRatings = async () => {
    setWriting('busy'); setError(null);
    try {
      const r = await post('/api/scans/write-ratings', { scan_ids: pending.map((i) => i.scan.id) });
      setWriting(r.failed ? null : `Wrote ${r.ok} file${r.ok === 1 ? '' : 's'}.`);
      if (r.failed) setError(new Error(`${r.failed} file${r.failed === 1 ? '' : 's'} couldn't be written: ${r.results.find((x) => !x.ok).error}`));
    } catch (e) { setWriting(null); setError(e); }
    state.reload();
  };
  const node = useMemo(() => {
    const find = (n) => (n.path === path ? n : n.dirs.map(find).find(Boolean));
    return find(lib.tree);
  }, [lib, path]);

  const click = (e, i) => {
    const p = images[i].path;
    if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      setSel(images.slice(a, b + 1).map((x) => x.path));
    } else if (e.metaKey || e.ctrlKey) {
      setSel((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p])); setAnchor(i);
    } else { setSel([p]); setAnchor(i); }
  };

  // A filter can hide what was selected or open.
  useEffect(() => {
    setSel((s) => (s.every((p) => images.some((i) => i.path === p)) ? s : s.filter((p) => images.some((i) => i.path === p))));
    setLoupe((l) => (l != null && l >= images.length ? (images.length ? images.length - 1 : null) : l));
  }, [images]);

  useEffect(() => {
    const k = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || loupe != null || dialogOpen()) return; // the viewer has its own keys
      const change = ratingKey(e);
      if (change && sel.length) { e.preventDefault(); rate(sel, change); return; }
      if (!images.length) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') { e.preventDefault(); setSel(images.map((x) => x.path)); }
      const i = images.findIndex((x) => x.path === sel.at(-1));
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const n = Math.max(0, Math.min(images.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
        setSel([images[n].path]); setAnchor(n); e.preventDefault();
      }
      if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { setLoupe(i); e.preventDefault(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }); // re-bound every render so it always sees the current selection

  if (state.error) return <section className="lib-main"><ErrorBox error={state.error} /></section>;
  if (!data) return <section className="lib-main span"><Skeleton /></section>;
  const uncatalogued = all.filter((i) => !i.scan).length;
  const selected = images.filter((i) => sel.includes(i.path));
  const open = loupe != null && images[loupe];

  return (
    <>
      <section className="lib-main">
        <div className="row spread">
          <div>
            <FolderName path={path} name={path.split('/').pop() || lib.tree.name} onRename={onRename} />
            {data.rolls.length ? data.rolls.map((r) => (
              <div key={r.id}>
                <div className="muted small"><a href={`#/rolls/${r.id}`} className="mono">{r.code || 'Open the roll'}</a>{[`${r.stock_manufacturer} ${r.stock_name}`, r.camera_names || r.camera_name, r.loaded_on && month(r.loaded_on), STATUS_LABEL[r.status]].filter(Boolean).map((x) => `, ${x}`).join('')}</div>
              </div>
            )) : <div className="muted small">{plural(all.length, 'image')}{node?.dirs.length ? ` · ${plural(node.dirs.length, 'subfolder')}` : ''}</div>}
          </div>
          {uncatalogued > 0 && <button onClick={onAdd}>{data.rolls.length ? `Add ${uncatalogued} new to a roll` : 'Add to a roll'}</button>}
        </div>
        {notes}
        {all.length > 0 && (
          <div className="row spread">
            <div className="row">
              {all.some((i) => i.scan) && (
                <>
                  <div className="seg" role="group" aria-label="Show">
                    {[['', 'All'], ['1', 'Picks'], ['none', 'Unflagged'], ['-1', 'Rejects']].map(([k, l]) => (
                      <button key={k} className={filter.flag === k ? 'on' : ''} aria-pressed={filter.flag === k} onClick={() => setFilter({ ...filter, flag: k })}>{l} {all.filter((i) => flagged(i, k)).length}</button>
                    ))}
                  </div>
                  <select className={`pill-select ${filter.stars ? 'set' : ''}`} aria-label="Rating" value={filter.stars} onChange={(e) => { setFilter({ ...filter, stars: Number(e.target.value) }); e.target.blur(); }}>
                    <option value="0">Any rating</option>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{plural(n, 'star')}{n < 5 ? ' and up' : ''}</option>)}
                  </select>
                </>
              )}
              {filter.stars > 0 && <span className="muted small">{images.length} of {all.length}</span>}
            </div>
            <div className="row">
              {pending.length > 0 && <button className="pill" disabled={writing === 'busy'} onClick={writeRatings} title="Writes only the stars and flags; every other tag stays as it is">{writing === 'busy' ? 'Writing…' : `Write ratings to ${plural(pending.length, 'file')}`}</button>}
              {writing && writing !== 'busy' && <span className="muted small" role="status">{writing}</span>}
              <input type="range" min="100" max="360" value={size} aria-label="Thumbnail size" title="Thumbnail size" style={{ width: 96 }}
                onChange={(e) => { setSize(Number(e.target.value)); localStorage.setItem('libThumb', e.target.value); }} />
            </div>
          </div>
        )}
        <ErrorBox error={error} />
        {!images.length && all.length > 0 && <Empty icon="grid" action={<button onClick={() => setFilter({ stars: 0, flag: '' })}>Show all</button>}>No images match this filter.</Empty>}
        {!all.length && <Empty icon="folder">No images directly in this folder{node?.dirs.length ? '. Pick a subfolder on the left.' : '.'}</Empty>}
        {images.length > 0 && <div className="bed"><div className="lib-thumbs" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${size}px, 100%), 1fr))` }}>
          {images.map((img, i) => (
            <figure key={img.path} data-i={i} title={img.name} className={`${sel.includes(img.path) ? 'on' : ''} ${img.scan?.flag === -1 ? 'rejected' : ''}`} onClick={(e) => click(e, i)} onDoubleClick={() => setLoupe(i)}>
              <div className="thumb corners"><img loading="lazy" src={picAt(img.path)} alt={img.name} draggable={false} /><Pencil flag={img.scan?.flag} /></div>
              <figcaption>
                {img.scan?.frame_number != null ? <span className="mono">{img.scan.frame_number}</span> : <span>Not in a roll</span>}
                <span>{img.scan?.exif_written_at && <Icon name="check" size={14} label="Metadata written to the file" />}<Stars value={img.scan?.rating} /></span>
              </figcaption>
            </figure>
          ))}
        </div></div>}
        {data.missing.length > 0 && <p className="muted small">{data.missing.length} catalogued file{data.missing.length > 1 ? 's are' : ' is'} missing from this folder. Run Sync to review.</p>}
      </section>
      <aside className="lib-panel">
        <Inspector key={sel.join('|')} selected={selected} all={all} rolls={data.rolls} reload={state.reload} onRate={(c) => rate(sel, c)} />
      </aside>
      {open && (
        <Viewer items={images.map((i) => ({ key: `${i.path} ${editCount(i.path)}`, src: picAt(i.path, 'large'), thumb: picAt(i.path), alt: i.name }))} index={loupe} onIndex={setLoupe}
          onLeave={(i) => { setSel([images[i].path]); setAnchor(i); }} onClose={() => setLoupe(null)} thumbOf={(i) => document.querySelector(`.lib-thumbs figure[data-i="${i}"] img`)}
          title={open.scan?.frame_number != null ? `Frame ${open.scan.frame_number}` : 'Not in a roll'} caption={open.name}
          rating={open.scan?.rating} flag={open.scan?.flag} onRate={open.scan?.frame_id ? (c) => rate([open.path], c) : null} onEdit={open.scan ? () => setEditing(toEdit.findIndex((f) => f.id === open.scan.id)) : null} error={error} />
      )}
      {editing != null && <Editor frames={toEdit} index={editing} onClose={async (i, changed) => { if (changed) await state.reload(); setLoupe(images.findIndex((x) => x.scan?.id === toEdit[i].id)); setEditing(null); }} />}
    </>
  );
}

/* ---------- Right-hand panel: info and metadata editing ---------- */

const asFrame = (scan) => ({ ...scan, id: scan.frame_id, number: scan.frame_number });

function Inspector({ selected, all, rolls, reload, onRate }) {
  if (!selected.length) {
    return <Empty icon="grid">Select an image to see and edit its camera, lens, location and film. Shift-click or {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}-click to select several.</Empty>;
  }
  const rollIds = [...new Set(selected.map((i) => i.scan?.roll_id).filter(Boolean))];
  const one = selected.length === 1 ? selected[0] : null;
  const others = one?.scan ? all.filter((i) => i.scan?.frame_id && i.scan.roll_id === one.scan.roll_id && i.scan.frame_id !== one.scan.frame_id).map((i) => asFrame(i.scan)) : [];
  const rated = selected.filter((i) => i.scan?.frame_id);
  const shared = (k) => (rated.every((i) => i.scan[k] === rated[0].scan[k]) ? rated[0]?.scan[k] : null);
  const roll = one?.scan && rolls.find((r) => r.id === one.scan.roll_id);
  return (
    <div className="stack">
      {one ? <img className="panel-preview" src={picAt(one.path)} alt="" /> : <h2>{selected.length} images selected</h2>}
      {one && (
        <div className="row spread" style={{ flexWrap: 'nowrap' }}>
          <strong style={{ fontSize: 17 }}>{one.scan ? `Frame ${one.scan.frame_number ?? '?'}` : 'Not in a roll yet'}</strong>
          <span className="mono small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={one.name}>{one.name}</span>
        </div>
      )}
      {rated.length > 0 && <div><Stars value={shared('rating')} onChange={(rating) => onRate({ rating })} /><FlagButtons value={shared('flag')} onChange={(flag) => onRate({ flag })} /></div>}
      {one?.scan && (
        <>
          {(one.scan.aperture || one.scan.shutter || roll) && (
            <div className="exposure">
              {[['Aperture', one.scan.aperture && `f/${one.scan.aperture}`], ['Shutter', one.scan.shutter], ['ISO', roll && (roll.shot_iso || roll.box_iso)]].map(([k, v]) => <div key={k}><span className="lbl">{k}</span><strong>{v || '–'}</strong></div>)}
            </div>
          )}
          <div className="small muted">
            {one.scan.notes && <div style={{ color: 'var(--text)' }}>{one.scan.notes}</div>}
            {one.scan.frame_id && <div>Taken <FrameDate id={one.scan.frame_id} value={one.scan.taken_at} /></div>}
            {one.scan.filter && <div>Filter: {one.scan.filter}</div>}
            {filedAt(roll) && <div>Negative: {filedAt(roll)}, frame {one.scan.frame_number}</div>}
            <div>{one.scan.exif_written_at ? `Metadata written ${when(one.scan.exif_written_at)}` : 'Metadata not written to the file yet'}</div>
          </div>
          {one.scan.frame_id && <SavedLocation frame={asFrame(one.scan)} others={others} start={roll} written={!!one.scan.exif_written_at} />}
        </>
      )}
      {one && window.glassine?.reveal && <button className="linkish small" onClick={async () => {
        const st = await get('/api/settings', { cache: false });
        if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${one.path}`);
      }}>Show in folder</button>}
      {rollIds.length === 0 && <p className="muted small">Add these images to a roll to edit their metadata.</p>}
      {rollIds.length > 1 && <p className="muted small">The selection spans {rollIds.length} rolls. Select images from one roll to edit.</p>}
      {rollIds.length === 1 && (
        <MetadataEditor key={rollIds[0]} roll={rolls.find((r) => r.id === rollIds[0])}
          scans={selected.filter((i) => i.scan?.roll_id === rollIds[0]).map((i) => i.scan)} reload={reload} />
      )}
    </div>
  );
}

function MetadataEditor({ roll, scans, reload }) {
  const gear = useLoad(() => Promise.all([get('/api/cameras'), get('/api/lenses'), get('/api/stocks')]));
  const [r, setR] = useState(() => ({
    camera_id: roll.camera_id ?? '', lens_id: roll.lens_id ?? '', location: roll.location ?? '', lat: roll.lat, lng: roll.lng,
    stock_id: roll.stock_id, lab: roll.lab ?? '', scanned_by: roll.scanned_by ?? '',
  }));
  const frames = scans.filter((s) => s.frame_id);
  const same = (k) => (frames.every((f) => (f[k] ?? '') === (frames[0]?.[k] ?? '')) ? frames[0]?.[k] ?? '' : null);
  const [f, setF] = useState(() => ({ lens_id: same('lens_id'), location: same('location') }));
  const [fDirty, setFDirty] = useState({});
  const place = same('location');
  useEffect(() => { if (!fDirty.location) setF((x) => ({ ...x, location: place })); }, [place]); // eslint-disable-line react-hooks/exhaustive-deps -- it can change with Change location
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState(false);
  const form = useRef(null);
  if (gear.error) return <ErrorBox error={gear.error} />;
  if (!gear.data) return <Skeleton />;
  const [cameras, lenses] = gear.data;
  const cameraLens = lenses.find((l) => l.id === cameras.find((c) => String(c.id) === String(r.camera_id))?.default_lens_id)?.name;
  const rollLens = lenses.find((l) => String(l.id) === String(r.lens_id))?.name
    || lenses.find((l) => l.id === cameras.find((c) => String(c.id) === String(r.camera_id))?.default_lens_id)?.name;

  const save = async (write) => {
    if (!form.current.reportValidity()) return; // e.g. a lens typed but not added yet
    setBusy(true); setError(null); setStatus(null);
    try {
      const num = (v) => (v === '' || v == null ? null : Number(v));
      await patch(`/api/rolls/${roll.id}`, {
        ...(roll.cameras?.length ? {} : { camera_id: num(r.camera_id) }), lens_id: num(r.lens_id), stock_id: Number(r.stock_id),
        location: r.location || null, lat: r.lat, lng: r.lng, lab: r.lab || null, scanned_by: r.scanned_by || null,
      });
      const body = {};
      if (fDirty.lens_id) body.lens_id = num(f.lens_id);
      if (fDirty.location) { body.location = f.location || null; if (f.place) body.place = f.place; }
      if (Object.keys(body).length) for (const fr of frames) await patch(`/api/frames/${fr.frame_id}`, body);
      let msg = 'Saved.';
      if (write) {
        const w = await post(`/api/rolls/${roll.id}/exif/write`, { scan_ids: write === 'roll' ? [] : scans.map((s) => s.id) });
        msg = `Saved and wrote ${w.ok} file${w.ok === 1 ? '' : 's'}${w.failed ? `, ${w.failed} failed: ${w.results.find((x) => !x.ok)?.error}` : ''}.`;
      } else msg += ' Write to files to update the images.';
      setStatus(msg); setFDirty({});
      reload();
    } catch (e) { setError(e); }
    setBusy(false);
  };

  const addTo = (i) => (row) => gear.setData((d) => d.map((l, j) => (j === i ? [...l, row] : l)));
  const pick = (label, key, i, extra) => (
    <GearPicker label={label} kind={['cameras', 'lenses', 'stocks'][i]} list={gear.data[i]} onAdded={addTo(i)} format={roll.format}
      value={r[key] ?? ''} onChange={(v) => setR((x) => ({ ...x, [key]: v }))} {...extra} />
  );
  const text = (label, key, placeholder) => (
    <label>{label}<input value={r[key] ?? ''} placeholder={placeholder} onChange={(e) => setR({ ...r, [key]: e.target.value })} /></label>
  );

  return (
    <>
    <form ref={form} className="stack" onSubmit={(e) => { e.preventDefault(); save(false); }}>
      <div className="section-label" style={{ marginBottom: 0 }}>Roll <a href={`#/rolls/${roll.id}`} className="mono">{roll.code}</a> · all frames</div>
      <div className="panel-form">
        {roll.cameras?.length > 0
          ? <div className="small muted">Cameras: {roll.camera_names}. <a href={`#/rolls/${roll.id}?tab=details`}>Change</a></div>
          : pick('Camera', 'camera_id', 0)}
        {pick('Lens', 'lens_id', 1, { empty: cameraLens ? `Camera default (${cameraLens})` : '—' })}
        <PlaceInput label="Location" value={r.location} onChange={(location, p) => setR((x) => ({ ...x, location, lat: p?.lat ?? null, lng: p?.lng ?? null }))} />
        {pick('Film stock', 'stock_id', 2, { required: true })}
        {text('Developed by', 'lab', "Lab name, or 'home'")}
        {text('Scanned by', 'scanned_by', 'Lab name, or you')}
      </div>
      {frames.length > 0 && (
        <>
          <div className="section-label" style={{ marginBottom: 0 }}>
            {frames.length === 1 ? `Frame ${scans[0].frame_number} only` : `These ${frames.length} frames only`}
          </div>
          <div className="panel-form">
            <GearPicker label="Lens" kind="lenses" list={lenses} onAdded={addTo(1)} value={f.lens_id} empty={rollLens ? `Roll lens (${rollLens})` : 'Roll lens'}
              onChange={(v) => { setF((x) => ({ ...x, lens_id: v })); setFDirty((x) => ({ ...x, lens_id: true })); }} />
            <PlaceInput label="Location" value={f.location} placeholder={f.location === null ? 'Mixed' : r.location ? `Roll: ${r.location}` : undefined}
              onChange={(location, p) => { setF((x) => ({ ...x, location, place: p && { lat: p.lat, lng: p.lng } })); setFDirty((x) => ({ ...x, location: true })); }} />
            <button type="button" onClick={() => setBulk(true)}>Date, filters and notes</button>
          </div>
        </>
      )}
      <ErrorBox error={error} />
      {status && <div className="muted small">{status}</div>}
      <div className="row">
        <button type="submit" disabled={busy}>Save</button>
        <button type="button" className="primary grow" disabled={busy} onClick={() => save('selection')}
          title="Save, then write camera, lens, film and location into the selected image files">
          {busy ? 'Working…' : `Save and write ${scans.length === 1 ? 'file' : `${scans.length} files`}`}
        </button>
      </div>
      <button type="button" className="ghost small" disabled={busy} onClick={() => save('roll')}>Save and write the whole roll</button>
    </form>
    {bulk && <BulkEdit frameIds={frames.map((x) => x.frame_id)} lenses={lenses} onClose={() => setBulk(false)} onDone={() => { setBulk(false); reload(); }} />}
    </>
  );
}
