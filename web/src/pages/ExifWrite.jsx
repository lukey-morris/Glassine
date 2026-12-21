import { useState } from 'react';
import { post } from '../api.js';
import { ErrorBox, Modal } from '../ui.jsx';

export default function ExifWrite({ roll, onDone }) {
  const [preview, setPreview] = useState(null);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(null);

  if (!roll.scans.length) return <p className="muted">No scans catalogued yet. Use the <a href={`#/rolls/${roll.id}?tab=scans`}>Scans</a> tab first.</p>;

  const loadPreview = async () => {
    setError(null); setResults(null);
    try { setPreview(await post(`/api/rolls/${roll.id}/exif/preview`)); } catch (e) { setError(e); }
  };
  const write = async () => {
    setConfirm(false); setBusy(true); setError(null);
    try { setResults(await post(`/api/rolls/${roll.id}/exif/write`)); onDone?.(); } catch (e) { setError(e); }
    setBusy(false);
  };
  const resultFor = (id) => results?.results.find((r) => r.scan_id === id);
  const guesses = preview?.filter((p) => /aperture|shutter/.test(p.assumed || '')).length;
  const written = roll.scans.filter((s) => s.exif_written_at).length;

  return (
    <div className="stack">
      <div className="card stack">
        <p style={{ margin: 0 }}>
          Writes the film camera, lens, exposure, ISO, date, GPS, notes, keywords and film fields into each scan, <strong>overwriting</strong> the
          digitising camera's EXIF. The original EXIF of each file is saved in the database before its first write.
        </p>
        <div className="muted small">{roll.scans.length} scans · {written} already written</div>
        <div className="row">
          <button onClick={loadPreview}>Preview tags (dry run)</button>
          <button className="primary" disabled={!preview || busy} onClick={() => setConfirm(true)}>{busy ? 'Writing…' : `Write ${preview?.length ?? ''} files`}</button>
        </div>
      </div>
      <ErrorBox error={error} />
      {results && (
        <div className={results.failed ? 'error' : 'notice'} style={results.failed ? undefined : { background: 'var(--green-bg)', borderColor: 'var(--green)', color: 'var(--green-ink)' }}>
          {results.ok} written, {results.failed} failed.
        </div>
      )}
      {guesses > 0 && (
        <div className="notice">{guesses} frame{guesses === 1 ? ' has' : 's have'} an aperture or shutter speed that Quick Shot only carried over. Those stay out of the files until you confirm them under <a href={`#/rolls/${roll.id}?tab=frames`}>Frames</a>.</div>
      )}
      {preview && (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>File</th><th>Frame</th><th>Sets</th><th>Result</th></tr></thead>
            <tbody>
              {preview.map((p) => {
                const r = resultFor(p.scan_id);
                return (
                  <tr key={p.scan_id} className="click" onClick={() => setOpen(p)}>
                    <td className="small mono">{p.path.split('/').pop()}</td>
                    <td>{p.frame_number ?? '—'}</td>
                    <td className="small">{summary(p.set)}</td>
                    <td className="small">
                      {r ? (r.ok ? <span className="badge green">written</span> : <span className="badge red" title={r.error}>failed: {r.error}</span>)
                        : p.already_written ? <span className="badge">written before</span> : null}
                      {r?.warnings?.length ? <div className="muted">{r.warnings.join('; ')}</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {confirm && (
        <Modal title="Write metadata to original files?" onClose={() => setConfirm(false)}>
          <p>This overwrites tags in {preview.length} file{preview.length === 1 ? '' : 's'} in place. Each file's original EXIF is kept in the database, so the data is not lost, but the files themselves change.</p>
          <button className="primary big" onClick={write}>Write {preview.length} files</button>
        </Modal>
      )}
      {open && (
        <Modal title={open.path.split('/').pop()} onClose={() => setOpen(null)}>
          <h3>Set</h3>
          <pre className="tags">{open.set.map((t) => `${t.tag} = ${t.value}`).join('\n')}</pre>
          <h3>Cleared</h3>
          <pre className="tags">{open.clear.join('\n')}</pre>
        </Modal>
      )}
    </div>
  );
}

function summary(set) {
  const g = (t) => set.find((x) => x.tag === t)?.value;
  return [g('EXIF:Model'), g('EXIF:LensModel'), g('EXIF:FNumber') && `f/${g('EXIF:FNumber')}`, g('EXIF:ExposureTime'), g('EXIF:ISO') && `ISO ${g('EXIF:ISO')}`, g('EXIF:DateTimeOriginal')]
    .filter(Boolean).join(' · ');
}
