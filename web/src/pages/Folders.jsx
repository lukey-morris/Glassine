import { useMemo, useState } from 'react';
import { get, post } from '../api.js';
import { folderLink } from '../router.js';
import { useLoad, ErrorBox, Empty, Skeleton, PageHead } from '../ui.jsx';
import { pic, picAt } from '../pictures.js';
import { plural } from '../format.js';
import Icon from '../icons.jsx';
import Viewer from '../Viewer.jsx';

const FIRST = 12; // folders not in a roll shown before "Show all"

/** What the last Sync found. */
export function SyncReport({ report, onClose, onChanged }) {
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
          <span key={u.path}>{i ? ', ' : ''}<button className="linkish" onClick={() => showFolder(u.path)}>{u.path}</button> ({u.images})</span>
        ))}{report.unlinked.length > 6 ? ` and ${report.unlinked.length - 6} more` : ''}</div>
      )}
    </div>
  );
}

/** A folder's name, which can be edited in place. */
function FolderName({ path, name, onRename, children = name }) {
  const [value, setValue] = useState(null); // null = not editing
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (value === null) {
    return (
      <div className="folder-name">
        {children}
        {path && <button type="button" className="icon-btn ghost" onClick={() => setValue(name)} aria-label={`Rename ${name}`} title="Rename folder"><Icon name="edit" size={18} /></button>}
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

const showFolder = (path) => { location.hash = folderLink(path); };
const lastOf = (path, lib) => path.split('/').pop() || lib.tree.name;

/** A picture from a folder, so scans can be told apart by more than a name. */
function FirstPicture({ path }) {
  const folder = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(path), { cache: false }), [path]);
  const first = folder.data?.images[0];
  return first ? <img loading="lazy" src={picAt(first.path)} alt="" /> : <span className="blank" />;
}

/** The photos folder as a list: scans that aren't in a roll first, then every folder and the roll in it. */
export default function Folders({ lib, onRename, onAdd, onBulk, onImport }) {
  const [all, setAll] = useState(false);
  const rolls = useLoad(() => get('/api/rolls'));
  const covers = useMemo(() => new Map((rolls.data || []).map((r) => [r.id, r.cover_scan_id])), [rolls.data]);
  if (!lib.tree.total && !lib.tree.dirs.length) {
    return <div className="card"><Empty icon="import" action={<button className="primary" onClick={onImport}>Import scans</button>}>No images in your photos folder yet. Bring in the scans a lab sent you, as a folder or a .zip.</Empty></div>;
  }
  const loose = all ? lib.unlinked : lib.unlinked.slice(0, FIRST);
  return (
    <>
      {lib.unlinked.length > 0 && (
        <section>
          <div className="row spread"><h2>Not in a roll yet</h2>{lib.unlinked.length > 1 && <button className="primary" onClick={onBulk}>Add all {lib.unlinked.length} to rolls</button>}</div>
          <p className="muted small" style={{ margin: '4px 0 12px' }}>Add these scans to a roll and Glassine can tag them with the camera, lens and film.</p>
          <div className="folders">
            {loose.map((u) => (
              <div key={u.path} className="folder">
                <FolderName path={u.path} name={lastOf(u.path, lib)} onRename={(name) => onRename(u.path, name)}><FirstPicture path={u.path} /><a href={folderLink(u.path)} title={u.path}>{lastOf(u.path, lib)}</a></FolderName>
                <span className="muted num">{plural(u.images, 'photo')}</span>
                <a className="btn" href={folderLink(u.path)}>Look at the photos</a>
                <button className={lib.unlinked.length > 1 ? '' : 'primary'} onClick={() => onAdd(u.path)}>Add to a roll</button>
              </div>
            ))}
          </div>
          {loose.length < lib.unlinked.length && <button onClick={() => setAll(true)}>Show all {lib.unlinked.length}</button>}
        </section>
      )}
      <section>
        <h2 style={{ marginBottom: 12 }}>{lib.tree.name}</h2>
        <div className="folders">
          {lib.tree.dirs.map((d) => <Branch key={d.path} node={d} depth={0} lib={lib} covers={covers} onRename={onRename} />)}
        </div>
      </section>
    </>
  );
}

function Branch({ node, depth, lib, covers, onRename }) {
  const [open, setOpen] = useState(depth === 0);
  const roll = lib.rolls[node.path];
  const loose = !roll && lib.unlinked.some((u) => u.path === node.path);
  if (loose && !node.dirs.length) return null; // it's in the list above
  const cover = roll && covers.get(roll.id);
  return (
    <>
      <div className="folder" style={{ '--depth': depth }}>
        <FolderName path={node.path} name={node.name} onRename={(name) => onRename(node.path, name)}>
          {node.dirs.length > 0 && <button type="button" className="twisty" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${node.name}`} onClick={() => setOpen(!open)}><Icon name={open ? 'down' : 'right'} size={16} /></button>}
          {cover ? <img loading="lazy" src={pic(cover)} alt="" /> : <Icon name="folder" />}
          <span>{node.name}</span>
        </FolderName>
        <span className="muted num">{node.total ? plural(node.total, 'photo') : ''}</span>
        <span className="muted">{roll && [roll.stock, roll.code].filter(Boolean).join(', ')}</span>
        {roll ? <a className="btn" href={`#/rolls/${roll.id}`}>Open roll</a> : node.images > 0 ? <a className="btn" href={folderLink(node.path)}>Look at the photos</a> : <span />}
      </div>
      {open && node.dirs.map((d) => <Branch key={d.path} node={d} depth={depth + 1} lib={lib} covers={covers} onRename={onRename} />)}
    </>
  );
}

/** One folder's photos, for scans that aren't in a roll yet. A roll's own are rated and edited on its contact sheet. */
export function FolderPage({ path, lib, notes, onRename, onAdd }) {
  const state = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(path), { cache: false }), [path]);
  const [open, setOpen] = useState(null);
  const { images = [], rolls = [], missing = [] } = state.data || {};
  const name = lastOf(path, lib), fresh = images.filter((i) => !i.scan).length;
  return (
    <>
      <div className="with-crumbs">
        <nav className="crumbs" aria-label="Breadcrumb"><a href="#/rolls">Rolls</a><i aria-hidden="true">/</i><a href="#/rolls?view=folders">Folders</a><i aria-hidden="true">/</i><span aria-current="page">{name}</span></nav>
        <PageHead title={<FolderName path={path} name={name} onRename={(n) => onRename(path, n)} />} sub={state.data ? `${plural(images.length, 'photo')}${fresh && !rolls.length ? ', not in a roll yet' : ''}` : ' '}>
          {rolls.map((r) => <a key={r.id} className="btn" href={`#/rolls/${r.id}`}>Open {r.code || 'the roll'}</a>)}
          {fresh > 0 && <button className="primary" onClick={() => onAdd(path)}>{rolls.length ? `Add ${fresh} new to a roll` : 'Add to a roll'}</button>}
        </PageHead>
      </div>
      {notes}
      <ErrorBox error={state.error} />
      {!state.data && !state.error && <Skeleton />}
      {state.data && !images.length && <Empty icon="folder">No images directly in this folder.</Empty>}
      {images.length > 0 && (
        <div className="bed"><div className="photos">
          {images.map((img, i) => (
            <button key={img.path} type="button" data-i={i} className="corners" title={img.name} aria-label={img.name} onClick={() => setOpen(i)}><img loading="lazy" src={picAt(img.path)} alt="" /></button>
          ))}
        </div></div>
      )}
      {missing.length > 0 && <p className="muted small">{missing.length} catalogued file{missing.length > 1 ? 's are' : ' is'} missing from this folder. Run Sync to review.</p>}
      {images[open] && (
        <Viewer items={images.map((i) => ({ key: i.path, src: picAt(i.path, 'large'), thumb: picAt(i.path), alt: i.name }))} index={open} onIndex={setOpen} onClose={() => setOpen(null)}
          thumbOf={(i) => document.querySelector(`.photos [data-i="${i}"] img`)} title={images[open].name} caption={images[open].scan ? '' : 'Not in a roll yet'} />
      )}
    </>
  );
}
