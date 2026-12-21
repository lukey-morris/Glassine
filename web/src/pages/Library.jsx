import { useEffect, useMemo, useRef, useState } from 'react';
import { get, post, patch } from '../api.js';
import { useLoad, Modal, ErrorBox, StatusBadge } from '../ui.jsx';
import { dateTime } from '../format.js';
import ImportDialog from './Import.jsx';
import PlaceInput from '../PlaceInput.jsx';
import GearPicker from '../picker.jsx';
import BulkEdit from '../BulkEdit.jsx';
import { filedAt } from '../format.js';
import { Stars, FlagButtons, ratingKey } from '../rating.jsx';

const desktop = typeof window !== 'undefined' && !!window.glassine?.desktop;
const thumb = (p, size = 'thumb') => `/api/fs/preview?size=${size}&path=${encodeURIComponent(p)}`;
const parentsOf = (p) => p.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'));

export default function Library({ query }) {
  const [lib, setLib] = useState(null);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [report, setReport] = useState(null);
  const [importing, setImporting] = useState(null); // { source } | { inPlace }
  const [dropping, setDropping] = useState(false);
  const current = query.path ?? null;

  useEffect(() => { get('/api/library', { cache: false }).then(setLib, setError); }, []);

  const sync = async () => {
    setSyncing(true); setError(null);
    try { const r = await post('/api/library/sync'); setLib(r); setReport(r); }
    catch (e) { setError(e); }
    setSyncing(false);
  };
  const open = (p) => { location.hash = `/library?path=${encodeURIComponent(p)}`; };

  // Drop a lab's folder or .zip anywhere on the page to import it.
  const onDrop = (e) => {
    e.preventDefault(); setDropping(false);
    const f = e.dataTransfer.files[0];
    const p = f && window.glassine?.pathForFile?.(f);
    if (p) setImporting({ source: p });
  };

  return (
    <div className="library" onDragOver={(e) => { if (desktop) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }} onDrop={onDrop}>
      <div className="row spread lib-toolbar">
        <h1 style={{ margin: 0 }}>Library</h1>
        <div className="row">
          {lib && <span className="muted small">{lib.tree.total} images · synced {dateTime(lib.synced_at).slice(11)}</span>}
          <button onClick={sync} disabled={syncing} title="Rescan the photos folder for new, moved and missing images">
            {syncing ? 'Syncing…' : '⟳ Sync'}
          </button>
          <button className="primary" onClick={() => setImporting({})}>Import…</button>
        </div>
      </div>
      <ErrorBox error={error} />
      {report && <SyncReport report={report} onOpen={open} onClose={() => setReport(null)} onChanged={sync} />}
      {dropping && <div className="drop-hint">Drop a folder or .zip of scans to import it</div>}
      {lib && (
        <div className="lib-grid">
          <aside className="lib-tree">
            <Tree node={lib.tree} rolls={lib.rolls} current={current ?? ''} onOpen={open} root />
          </aside>
          {current == null
            ? <Overview lib={lib} onOpen={open} onAdd={(p) => setImporting({ inPlace: p })} />
            : <Folder key={current} path={current} lib={lib} onAdd={() => setImporting({ inPlace: current })} />}
        </div>
      )}
      {importing && (
        <ImportDialog {...importing} onClose={() => setImporting(null)}
          onDone={async (r) => { setImporting(null); setReport(null); setLib(await get('/api/library', { cache: false })); open(r.folder); }} />
      )}
    </div>
  );
}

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
    <div className="card small sync-report">
      <div className="row spread"><strong>Sync finished</strong><button className="ghost" style={{ minHeight: 0, padding: '.1rem .4rem' }} onClick={onClose} aria-label="Close">✕</button></div>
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
          <button disabled={busy} onClick={forget} title="Removes them from Glassine only">Forget them</button>
        </div>
      )}
      {report.unlinked.length > 0 && (
        <div>Not in a roll yet: {report.unlinked.slice(0, 6).map((u, i) => (
          <span key={u.path}>{i ? ', ' : ''}<a href="#" onClick={(e) => { e.preventDefault(); onOpen(u.path); }}>{u.path}</a> ({u.images})</span>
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
      <div className={`tree-row ${current === node.path ? 'on' : ''}`} onClick={() => onOpen(node.path)}>
        <span className="twisty" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{node.dirs.length ? (open ? '▾' : '▸') : ''}</span>
        <span className="grow name" title={node.path || node.name}>{root ? `📁 ${node.name}` : node.name}</span>
        {roll && <span className="badge" title={roll.stock}>{roll.code}</span>}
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

function Overview({ lib, onOpen, onAdd }) {
  const rolls = Object.values(lib.rolls).sort((a, b) => String(b.code).localeCompare(String(a.code)));
  return (
    <section className="lib-main stack span">
      {lib.tree.total === 0 && <p className="muted">No images in your photos folder yet. Use <strong>Import</strong> to bring in scans from a lab.</p>}
      {lib.unlinked.length > 0 && (
        <div className="card stack">
          <h2>Folders not in a roll</h2>
          <p className="muted small" style={{ margin: 0 }}>Add them to a roll so Glassine can tag the scans with the camera, lens and film.</p>
          {lib.unlinked.map((u) => (
            <div key={u.path} className="row spread">
              <a href="#" className="mono" onClick={(e) => { e.preventDefault(); onOpen(u.path); }}>{u.path}</a>
              <span className="row"><span className="muted small">{u.images} images</span><button onClick={() => onAdd(u.path)}>Add to a roll</button></span>
            </div>
          ))}
        </div>
      )}
      {rolls.length > 0 && (
        <div className="sheet">
          {rolls.map((r) => <RollTile key={r.id} roll={r} onOpen={onOpen} />)}
        </div>
      )}
    </section>
  );
}

function RollTile({ roll, onOpen }) {
  const folder = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(roll.folder), { cache: false }), [roll.folder]);
  const first = folder.data?.images[0];
  return (
    <figure onClick={() => onOpen(roll.folder)} style={{ cursor: 'pointer' }}>
      {first ? <img loading="lazy" src={thumb(first.path)} alt="" /> : <div className="thumb-empty" />}
      <figcaption><strong className="mono">{roll.code}</strong> <span className="muted">{roll.stock}</span></figcaption>
    </figure>
  );
}

function Folder({ path, lib, onAdd }) {
  const state = useLoad(() => get('/api/library/folder?path=' + encodeURIComponent(path), { cache: false }), [path]);
  const [sel, setSel] = useState([]); // selected image paths
  const [anchor, setAnchor] = useState(null);
  const [loupe, setLoupe] = useState(null);
  const [size, setSize] = useState(() => Number(localStorage.getItem('libThumb') || 180));
  const data = state.data;
  const [filter, setFilter] = useState({ stars: 0, flag: '' });
  const [error, setError] = useState(null);
  const [writing, setWriting] = useState(null); // null | 'busy' | result text
  const all = data?.images || [];
  const images = useMemo(() => all.filter((i) => (i.scan?.rating || 0) >= filter.stars
    && (!filter.flag || (filter.flag === 'none' ? !i.scan?.flag : i.scan?.flag === Number(filter.flag)))), [all, filter]);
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
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.querySelector('.modal')) return;
      const change = ratingKey(e);
      if (change && (loupe != null || sel.length)) { e.preventDefault(); rate(loupe != null ? [images[loupe].path] : sel, change); return; }
      if (loupe != null || !images.length || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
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
  if (!data) return <section className="lib-main"><p className="muted">Loading…</p></section>;
  const uncatalogued = all.filter((i) => !i.scan).length;
  const selected = images.filter((i) => sel.includes(i.path));

  return (
    <>
      <section className="lib-main">
        <div className="row spread" style={{ marginBottom: '.75rem' }}>
          <div>
            <div className="mono small muted">{path || 'Photos folder'}</div>
            <div className="row">
              {data.rolls.map((r) => (
                <a key={r.id} href={`#/rolls/${r.id}`} className="row" style={{ gap: '.4rem' }}>
                  <strong className="mono">{r.code}</strong><span>{r.stock_manufacturer} {r.stock_name}</span><StatusBadge status={r.status} />
                </a>
              ))}
              {!data.rolls.length && <span className="muted">{all.length} image{all.length === 1 ? '' : 's'}{node?.dirs.length ? ` · ${node.dirs.length} subfolder${node.dirs.length > 1 ? 's' : ''}` : ''}</span>}
            </div>
          </div>
          <div className="row">
            {uncatalogued > 0 && <button onClick={onAdd}>{data.rolls.length ? `Add ${uncatalogued} new to a roll` : 'Add to a roll'}</button>}
            {images.length > 0 && <input type="range" min="100" max="360" value={size} title="Thumbnail size" style={{ width: 110, minHeight: 0 }}
              onChange={(e) => { setSize(Number(e.target.value)); localStorage.setItem('libThumb', e.target.value); }} />}
          </div>
        </div>
        {all.some((i) => i.scan) && (
          <div className="row small lib-filter">
            <label className="row">Show
              <select value={filter.stars} onChange={(e) => { setFilter({ ...filter, stars: Number(e.target.value) }); e.target.blur(); }}>
                <option value="0">any rating</option>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{'★'.repeat(n)}{n < 5 ? ' and up' : ''}</option>)}
              </select>
            </label>
            <select aria-label="Flag" value={filter.flag} onChange={(e) => { setFilter({ ...filter, flag: e.target.value }); e.target.blur(); }}>
              <option value="">any flag</option><option value="1">picks</option><option value="none">unflagged</option><option value="-1">rejects</option>
            </select>
            {images.length !== all.length && <span className="muted">{images.length} of {all.length}</span>}
            <span className="grow" />
            {pending.length > 0 && <button disabled={writing === 'busy'} onClick={writeRatings} title="Writes only the stars and flags; every other tag stays as it is">{writing === 'busy' ? 'Writing…' : `Write ratings to ${pending.length} file${pending.length === 1 ? '' : 's'}`}</button>}
            {writing && writing !== 'busy' && <span className="muted">{writing}</span>}
          </div>
        )}
        <ErrorBox error={error} />
        {!images.length && all.length > 0 && <p className="muted">No images match this filter.</p>}
        {!all.length && <p className="muted">No images directly in this folder{node?.dirs.length ? '. Pick a subfolder on the left.' : '.'}</p>}
        <div className="lib-thumbs" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {images.map((img, i) => (
            <figure key={img.path} className={`${sel.includes(img.path) ? 'on' : ''} ${img.scan?.flag === -1 ? 'rejected' : ''}`} onClick={(e) => click(e, i)} onDoubleClick={() => setLoupe(i)}>
              <img loading="lazy" src={thumb(img.path)} alt={img.name} draggable={false} />
              <figcaption className="row spread">
                <span>{img.scan?.frame_number != null ? <><strong>#{img.scan.frame_number}</strong>{img.scan.flag === 1 && <span title="Pick"> ⚑</span>} <Stars value={img.scan.rating} /></> : <span className="muted">—</span>}</span>
                <span className="muted" title={img.name}>{img.name}{img.scan?.exif_written_at ? ' ✓' : ''}</span>
              </figcaption>
            </figure>
          ))}
        </div>
        {data.missing.length > 0 && <p className="muted small">{data.missing.length} catalogued file{data.missing.length > 1 ? 's are' : ' is'} missing from this folder. Run Sync to review.</p>}
      </section>
      <aside className="lib-panel">
        <Inspector key={sel.join('|')} selected={selected} rolls={data.rolls} reload={state.reload} onRate={(c) => rate(sel, c)} />
      </aside>
      {loupe != null && images[loupe] && <Loupe onRate={(c) => rate([images[loupe].path], c)} images={images} index={loupe} onIndex={(i) => { setLoupe(i); setSel([images[i].path]); setAnchor(i); }} onClose={() => setLoupe(null)} />}
    </>
  );
}

function Loupe({ images, index, onIndex, onClose, onRate }) {
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'ArrowRight' && index < images.length - 1) onIndex(index + 1);
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [index, images.length, onIndex, onClose]);
  const img = images[index];
  return (
    <div className="loupe" onClick={onClose}>
      <img src={thumb(img.path, 'large')} alt={img.name} />
      <div className="loupe-cap">{img.scan?.frame_number != null ? `#${img.scan.frame_number} · ` : ''}{img.name} · {index + 1} / {images.length}</div>
      {img.scan?.frame_id && <div className="row loupe-rate" onClick={(e) => e.stopPropagation()}><Stars value={img.scan.rating} onChange={(rating) => onRate({ rating })} /><FlagButtons value={img.scan.flag} onChange={(flag) => onRate({ flag })} /></div>}
    </div>
  );
}

/* ---------- Right-hand panel: info and metadata editing ---------- */

function Inspector({ selected, rolls, reload, onRate }) {
  if (!selected.length) {
    return <p className="muted small">Select an image to see and edit its camera, lens, location and film. Shift- or ⌘-click to select several.</p>;
  }
  const rollIds = [...new Set(selected.map((i) => i.scan?.roll_id).filter(Boolean))];
  const one = selected.length === 1 ? selected[0] : null;
  const rated = selected.filter((i) => i.scan?.frame_id);
  const shared = (k) => (rated.every((i) => i.scan[k] === rated[0].scan[k]) ? rated[0]?.scan[k] : null);
  const roll = one?.scan && rolls.find((r) => r.id === one.scan.roll_id);
  return (
    <div className="stack">
      {one ? <img className="panel-preview" src={thumb(one.path)} alt="" /> : <div className="muted small">{selected.length} images selected</div>}
      {rated.length > 0 && <div className="row"><Stars value={shared('rating')} onChange={(rating) => onRate({ rating })} /><FlagButtons value={shared('flag')} onChange={(flag) => onRate({ flag })} /></div>}
      {one && (
        <div className="small">
          <div className="mono">{one.name}</div>
          {one.scan ? (
            <div className="muted">
              Frame {one.scan.frame_number ?? '?'}{one.scan.aperture ? ` · f/${one.scan.aperture}` : ''}{one.scan.shutter ? ` · ${one.scan.shutter}` : ''}
              {one.scan.taken_at && <> · {dateTime(one.scan.taken_at)}</>}
              {one.scan.notes && <div style={{ color: 'var(--text)' }}>{one.scan.notes}</div>}
              {one.scan.filter && <div>Filter: {one.scan.filter}</div>}
              {filedAt(roll) && <div style={{ color: 'var(--text)' }}>🗂 {filedAt(roll)}, frame {one.scan.frame_number}</div>}
              <div>{one.scan.exif_written_at ? `Metadata written ${dateTime(one.scan.exif_written_at)}` : 'Metadata not written to the file yet'}</div>
            </div>
          ) : <div className="muted">Not in a roll yet.</div>}
          {window.glassine?.reveal && <button className="ghost small" style={{ paddingLeft: 0 }} onClick={async () => {
            const st = await get('/api/settings', { cache: false });
            if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${one.path}`);
          }}>Show in folder</button>}
        </div>
      )}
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
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState(false);
  const form = useRef(null);
  if (gear.error) return <ErrorBox error={gear.error} />;
  if (!gear.data) return <p className="muted small">Loading…</p>;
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
            <button type="button" onClick={() => setBulk(true)}>Date, filters and notes…</button>
          </div>
        </>
      )}
      <ErrorBox error={error} />
      {status && <div className="muted small">{status}</div>}
      <div className="row">
        <button type="submit" disabled={busy}>Save</button>
        <button type="button" className="primary grow" disabled={busy} onClick={() => save('selection')}
          title="Save, then write camera, lens, film and location into the selected image files">
          {busy ? 'Working…' : `Save & write ${scans.length === 1 ? 'file' : `${scans.length} files`}`}
        </button>
      </div>
      <button type="button" className="ghost small" disabled={busy} onClick={() => save('roll')}>Save & write the whole roll</button>
    </form>
    {bulk && <BulkEdit frameIds={frames.map((x) => x.frame_id)} lenses={lenses} onClose={() => setBulk(false)} onDone={() => { setBulk(false); reload(); }} />}
    </>
  );
}
