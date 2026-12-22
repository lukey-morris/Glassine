import { useEffect, useState } from 'react';
import { get, post } from '../api.js';
import { ErrorBox, Modal, Skeleton } from '../ui.jsx';
import Icon from '../icons.jsx';
import ReferencePhoto from '../ReferencePhoto.jsx';

function FolderBrowser({ start, onPick }) {
  const [path, setPath] = useState(start || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setError(null);
    get('/api/fs?path=' + encodeURIComponent(path), { cache: false }).then(setData, (e) => {
      // A saved folder that no longer exists: fall back to the root.
      if (path && e.status === 404) setPath(''); else setError(e);
    });
  }, [path]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Skeleton />;
  return (
    <div className="card stack">
      <div className="row spread">
        <div className="mono small">Photos folder{data.path ? ` / ${data.path.split('/').join(' / ')}` : ''}</div>
        <button className="primary" disabled={!data.images.length} onClick={() => onPick(data.path)}>
          Use this folder ({data.images.length} image{data.images.length === 1 ? '' : 's'})
        </button>
      </div>
      <div className="dir-list">
        {data.parent !== null && <button onClick={() => setPath(data.parent)}><Icon name="left" size={18} />Up one folder</button>}
        {data.dirs.map((d) => <button key={d.path} onClick={() => setPath(d.path)}><Icon name="folder" size={18} />{d.name}</button>)}
        {!data.dirs.length && !data.images.length && <p className="muted small">Empty folder.</p>}
      </div>
    </div>
  );
}

/** Optional renaming of the roll's scans to match the negatives, always previewed. */
function FileNames({ roll, onDone }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const renamed = roll.scans.filter((s) => s.original_name).length;
  const open = async () => { setError(null); try { setPlan(await get(`/api/rolls/${roll.id}/rename`, { cache: false })); } catch (e) { setError(e); } };
  const run = async (undo) => {
    setBusy(true); setError(null);
    try { await post(`/api/rolls/${roll.id}/rename${undo ? '/undo' : ''}`); setPlan(null); onDone(); } catch (e) { setError(e); }
    setBusy(false);
  };
  const change = plan?.items.filter((i) => !i.same) || [];
  const bad = change.filter((i) => !i.ok).length;
  return (
    <div className="card stack">
      <div className="row spread">
        <div>
          <h3 style={{ margin: 0 }}>File names</h3>
          <div className="muted small">Optional: name the scans after the roll and frame, like <span className="mono">{roll.code}_22</span>. {renamed > 0 && `${renamed} renamed so far.`}</div>
        </div>
        <div className="row">
          {renamed > 0 && <button disabled={busy} onClick={() => run(true)}>Put original names back</button>}
          <button disabled={busy} onClick={open}>Preview new names</button>
        </div>
      </div>
      {!plan && <ErrorBox error={error} />}
      {plan && (
        <Modal title="Rename scans" onClose={() => setPlan(null)}>
          <div className="stack">
            {change.length === 0 ? <p>Every scan already has its name.</p> : (
              <>
                <p className="small" style={{ margin: 0 }}>Nothing is ever overwritten, and you can put the original names back later. If these files are already in a Lightroom catalogue,
                  rename them in Lightroom instead, because it loses track of files renamed elsewhere.</p>
                <div className="table-wrap" style={{ maxHeight: '45vh', overflow: 'auto' }}>
                  <table>
                    <thead><tr><th>Now</th><th>New name</th></tr></thead>
                    <tbody>{change.map((i) => (
                      <tr key={i.scan_id}><td className="mono small">{i.file}</td><td className="mono small">{i.new_name}{!i.ok && <div style={{ color: 'var(--red)' }}>{i.problem}</div>}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
            <ErrorBox error={error} />
            {bad > 0 && <div className="notice">Sort out the {bad} file{bad === 1 ? '' : 's'} marked in red first. Renaming is all or nothing.</div>}
            {change.length > 0 && <button className="primary big" disabled={busy || bad > 0} onClick={() => run(false)}>Rename {change.length} file{change.length === 1 ? '' : 's'}</button>}
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function ScanIngest({ roll, onDone, onRenamed }) {
  const [folder, setFolder] = useState(roll.folder || null);
  const [browsing, setBrowsing] = useState(!roll.folder);
  const [offset, setOffset] = useState(0);
  const [overrides, setOverrides] = useState({});
  const [kind, setKind] = useState('final');
  const [markScanned, setMarkScanned] = useState(roll.status === 'developed');
  const [scanSetup, setScanSetup] = useState(roll.scan_setup || localStorage.getItem('scanSetup') || '');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!folder || browsing) return;
    let live = true;
    setError(null);
    post(`/api/rolls/${roll.id}/scans/preview`, { folder, offset, overrides })
      .then((p) => live && setPreview(p), (e) => live && setError(e));
    return () => { live = false; };
  }, [folder, browsing, offset, JSON.stringify(overrides), roll.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = async () => {
    setBusy(true); setError(null);
    try {
      if (scanSetup) localStorage.setItem('scanSetup', scanSetup);
      const r = await post(`/api/rolls/${roll.id}/scans/commit`, { folder, offset, overrides, kind, mark_scanned: markScanned, scan_setup: scanSetup || null });
      onDone(r);
    } catch (e) { setError(e); }
    setBusy(false);
  };

  const names = roll.scans.length > 0 && roll.code && <FileNames roll={roll} onDone={onRenamed} />;
  if (browsing) {
    return (
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>Pick the folder inside your photos folder that holds this roll's scans (for example YYYY/{roll.code || 'YYYY-NNN'}_Stock/).</p>
        <FolderBrowser start={folder ? folder.split('/').slice(0, -1).join('/') : ''} onPick={(p) => { setFolder(p); setBrowsing(false); setOverrides({}); }} />
      </div>
    );
  }

  const setOverride = (file, val) => setOverrides((o) => ({ ...o, [file]: val === '' ? null : Number(val) }));
  const clearOverride = (file) => setOverrides((o) => { const n = { ...o }; delete n[file]; return n; });
  const photos = roll.frames.some((f) => f.photo); // shown beside the scans, to catch a wrong offset
  const mapped = preview?.mapping.filter((m) => !m.skipped).length ?? 0;

  return (
    <div className="stack">
      {names}
      <div className="card form-grid">
        <label className="wide">Folder
          <div className="row" style={{ marginTop: 4 }}>
            <span className="mono grow">{folder}</span>
            <button onClick={() => setBrowsing(true)}>Change</button>
          </div>
        </label>
        <label>Offset (file 1 is frame {1 + offset})
          <div className="stepper" style={{ marginTop: 4 }}>
            <button aria-label="Earlier frame" onClick={() => setOffset(offset - 1)}><Icon name="minus" size={18} /></button><output>{offset > 0 ? `+${offset}` : offset}</output><button aria-label="Later frame" onClick={() => setOffset(offset + 1)}><Icon name="plus" size={18} /></button>
          </div>
        </label>
        <label>These files are
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="final">Final (converted)</option>
            <option value="inverted">Inverted</option>
            <option value="raw_scan">Raw camera scan</option>
          </select>
        </label>
        <label>Scan setup<input value={scanSetup} placeholder="X-A3 + macro + RGB light" onChange={(e) => setScanSetup(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={markScanned} onChange={(e) => setMarkScanned(e.target.checked)} /> Mark roll as scanned</label>
      </div>

      <ErrorBox error={error} />
      {preview && (
        <>
          <div className="row spread">
            <div className="small muted">
              {preview.mapping.length} files · {preview.logged_frames} logged frames
              {preview.will_create_frames > 0 && <> · <span className="badge amber">{preview.will_create_frames} new frame{preview.will_create_frames > 1 ? 's' : ''} will be created</span></>}
            </div>
            <button className="primary" disabled={busy || !mapped} onClick={commit}>Save {mapped} scan{mapped === 1 ? '' : 's'}</button>
          </div>
          <div className="card table-wrap">
            <table>
              <thead><tr><th></th><th>File</th><th>Frame</th>{photos && <th>Reference</th>}<th></th></tr></thead>
              <tbody>
                {preview.mapping.map((m) => (
                  <tr key={m.path} style={m.skipped ? { opacity: 0.5 } : undefined}>
                    <td><img className="thumb-sm" loading="lazy" src={`/api/fs/preview?path=${encodeURIComponent(m.path)}`} alt="" /></td>
                    <td className="small mono">{m.file}{m.existing_scan_id && <div className="muted">already catalogued</div>}{m.other_roll && <div style={{ color: 'var(--red)' }}>belongs to another roll</div>}</td>
                    <td style={{ width: 110 }}>
                      <input type="number" inputMode="numeric" value={m.frame_number ?? ''} placeholder="skip"
                        onChange={(e) => setOverride(m.file, e.target.value)} />
                    </td>
                    {photos && <td><ReferencePhoto frame={roll.frames.find((f) => f.number === m.frame_number)} /></td>}
                    <td className="small">
                      {m.skipped ? <span className="badge">skipped</span> : m.new_frame ? <span className="badge amber">new frame</span> : <span className="badge green">matched</span>}
                      {m.duplicate && <span className="badge amber">duplicate</span>}
                      {m.overridden && <button className="linkish small" onClick={() => clearOverride(m.file)}>reset</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
