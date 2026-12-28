import { useMemo, useState } from 'react';
import { get, post } from './api.js';
import { useWidth, Empty } from './ui.jsx';
import { filedAt, isAssumed, stockName } from './format.js';
import { Settings as Exposure } from './pages/Logger.jsx';
import { FrameDate } from './EditDate.jsx';
import { MarkedImage, marksOf } from './Marks.jsx';
import Icon from './icons.jsx';
import { SavedLocation } from './FrameLocation.jsx';
import Viewer from './Viewer.jsx';
import Editor from './Editor.jsx';
import { editCount, pic } from './pictures.js';
import Glass from './Glass.jsx';
import { Pencil, Stars } from './rating.jsx';
import { useOwnFormats } from './formats.js';
import { ExtraExposures, exposureExtras } from './Exposures.jsx';

// How film is cut and shown: frames in a strip at full width, frame shape, and the narrowest a frame may get.
const FILM = {
  '35mm': { per: 6, ratio: '3 / 2', min: 130 },
  half_frame: { per: 8, ratio: '3 / 4', min: 90 },
  120: { per: 4, ratio: '1 / 1', min: 150 },
};

const titleOf = (roll, s) => { const f = roll.frames.find((x) => x.id === s.frame_id); return f ? `Frame ${f.number}` : s.path.split('/').pop(); };

/** The roll's scans laid out as cut film in a sleeve. Sheet film is a plain grid. */
export default function ContactSheet({ roll, reload }) {
  const [open, setOpen] = useState(null); // which scan the viewer shows
  const [rated, setRated] = useState({}); // stars and flags just given, by frame id, ahead of the server
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const toEdit = useMemo(() => roll.scans.map((s) => ({ id: s.id, path: s.path, edit: s.edit, title: titleOf(roll, s) })), [roll]);
  const [ref, width] = useWidth();
  const [shown, setShown] = useState(() => localStorage.getItem('hideMarks') !== '1');
  const [glass, setGlass] = useState(() => localStorage.getItem('loupe') !== '0');
  const show = (on) => { setShown(on); if (on) localStorage.removeItem('hideMarks'); else localStorage.setItem('hideMarks', '1'); };
  const frames = new Map(roll.frames.map((f) => [f.id, { ...f, ...rated[f.id] }]));
  if (!roll.scans.length) {
    return <div className="bed"><Empty icon="loupe" action={<a className="btn primary" href={`#/rolls/${roll.id}?tab=scans`}>Add scans</a>}>No scans yet. Pick the folder they're in and Glassine lays them out here.</Empty></div>;
  }
  // Formats of your own are cut in strips when their frame size is known.
  const own = useOwnFormats().find((f) => f.name === roll.format);
  const film = FILM[roll.format] || (own?.width_mm && own.height_mm ? { per: own.width_mm < 30 ? 8 : 5, ratio: `${own.width_mm} / ${own.height_mm}`, min: 100 } : null);
  const holes = ['35mm', 'half_frame'].includes(roll.format);
  const cols = film && Math.max(2, Math.min(film.per, Math.floor(width / film.min)));
  const strips = film ? Array.from({ length: Math.ceil(roll.scans.length / cols) }, (_, i) => roll.scans.slice(i * cols, (i + 1) * cols)) : [];
  const edge = stockName(roll).toUpperCase();
  const cell = (s, ratio) => (
    <button key={s.id} type="button" data-scan={s.id} onClick={() => setOpen(roll.scans.indexOf(s))} aria-label={`Frame ${frames.get(s.frame_id)?.number ?? 'not matched'}`}>
      <MarkedImage loading="lazy" src={pic(s.id)} alt="" style={{ aspectRatio: ratio }} marks={shown ? marksOf(frames.get(s.frame_id), s) : []} />
      <Pencil flag={frames.get(s.frame_id)?.flag} />
    </button>
  );
  const scan = open != null && roll.scans[open], frame = scan && frames.get(scan.frame_id);
  const rate = async (change) => {
    setError(null);
    setRated((r) => ({ ...r, [frame.id]: { ...r[frame.id], ...change } }));
    try { await post('/api/frames/bulk', { frame_ids: [frame.id], set: change }); }
    catch (e) { setError(e); setRated((r) => ({ ...r, [frame.id]: undefined })); }
    reload();
  };
  return (
    <>
      <div className="row spread sheet-tools">
        <span className="muted">Click a frame to open it. Your picks are ringed in red.</span>
        <span className="row">
          {roll.frames.some((f) => f.marks) && <label className="check"><input type="checkbox" checked={shown} onChange={(e) => show(e.target.checked)} /> Show marks from your tablet</label>}
          <button type="button" className="loupe-switch" aria-pressed={glass} onClick={() => { setGlass(!glass); localStorage.setItem('loupe', glass ? '0' : '1'); }}><Icon name="loupe" />{glass ? 'Put loupe away' : 'Use loupe'}</button>
        </span>
      </div>
      <Glass on={glass && !scan} large={(id) => pic(id, 'large')}>
      <section className="sleeve" aria-label="Contact sheet" ref={ref}>
        {width > 0 && film && strips.map((strip) => {
          const grid = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
          const n = (s) => frames.get(s.frame_id)?.number ?? '?';
          return (
            <div key={strip[0].id} className="strip-set">
              <div className="strip">
                <div className="cells" style={grid} aria-hidden="true">{strip.map((s) => <span key={s.id} className="edge"><span>{n(s)}</span>{roll.format === '35mm' && <span style={{ opacity: 0.75 }}>{n(s)}A</span>}</span>)}</div>
                {holes && <div className="holes" />}
                <div className="cells" style={grid}>{strip.map((s) => cell(s, film.ratio))}</div>
                {holes && <div className="holes" />}
                <div className="edge" aria-hidden="true"><span>{edge}</span>{cols > 3 && <span>{edge}</span>}</div>
              </div>
              <div className="strip-caps" style={grid}>{strip.map((s) => <Caption key={s.id} scan={s} f={frames.get(s.frame_id)} />)}</div>
            </div>
          );
        })}
        {!film && (
          <div className="sheet">
            {roll.scans.map((s) => <figure key={s.id}>{cell(s)}<figcaption><strong>Frame {frames.get(s.frame_id)?.number ?? '?'}</strong><Caption scan={s} f={frames.get(s.frame_id)} /></figcaption></figure>)}
          </div>
        )}
      </section>
      </Glass>
      {scan && (
        <Viewer items={roll.scans.map((s) => ({ key: `${s.id} ${editCount(s.id)}`, src: pic(s.id, 'large'), thumb: pic(s.id), alt: `Frame ${frames.get(s.frame_id)?.number ?? 'not matched'}`, marks: shown ? marksOf(frames.get(s.frame_id), s) : [] }))}
          index={open} onIndex={(i) => { setError(null); setOpen(i); }} onClose={() => setOpen(null)} thumbOf={(i) => document.querySelector(`[data-scan="${roll.scans[i].id}"] img`)}
          title={`Frame ${frame?.number ?? '?'}`} caption={[frame?.aperture && `f/${frame.aperture}`, frame?.shutter, frame?.location].filter(Boolean).join(' · ')}
          rating={frame?.rating} flag={frame?.flag} onRate={frame ? rate : null} onEdit={() => setEditing(true)} error={error}>
          <ScanDetails key={scan.id} roll={roll} scan={scan} frame={frame} />
        </Viewer>
      )}
      {editing && <Editor frames={toEdit} index={open} onClose={async (i, changed) => { if (changed) await reload(); setOpen(i); setEditing(false); }} />}
    </>
  );
}

function Caption({ scan, f }) {
  const set = [['aperture', f?.aperture && `f/${f.aperture}`], ['shutter', f?.shutter]].filter(([, v]) => v);
  return (
    <div>
      {f?.exposures && <span className="badge">{f.exposures.length + 1} exposures</span>}
      <div className="mono" title={f?.lens_name || undefined}>{set.map(([k, v]) => <span key={k} className={isAssumed(f, k) ? 'assumed' : ''} title={isAssumed(f, k) ? 'Assumed' : undefined}>{v} </span>)}</div>
      <div className="row" style={{ gap: 4 }}>
        <Stars value={f?.rating} />
        {scan.exif_written_at && <Icon name="check" size={14} label="Metadata written to the file" />}
        {scan.kind !== 'final' && <span>{scan.kind.replace('_', ' ')}</span>}
      </div>
      {f?.notes && <p title={f.notes}>{f.notes}</p>}
    </div>
  );
}

const FrameLine = ({ f }) => (f ? (
  <div className="muted">
    {(f.aperture || f.shutter || f.lens_name) && <Exposure f={f} lensName={f.lens_name} />}
    {f.exposure_comp ? ` · ${f.exposure_comp > 0 ? '+' : ''}${f.exposure_comp} EV` : null}{f.filter ? ` · ${f.filter}` : ''}
    {exposureExtras(f) && <div>{exposureExtras(f)}</div>}
    <div>Taken <FrameDate id={f.id} value={f.taken_at} /></div>
    <ExtraExposures frame={f} />
    {f.notes && <div style={{ color: 'var(--text)' }}>{f.notes}</div>}
  </div>
) : null);

/** What the viewer keeps behind its Details button. */
function ScanDetails({ roll, scan, frame }) {
  const [exif, setExif] = useState(null);
  return (
    <div className="stack">
      <FrameLine f={frame} />
      {frame && <SavedLocation frame={frame} others={roll.frames.filter((f) => f.id !== frame.id)} start={roll} written={!!scan.exif_written_at} />}
      <div className="small row"><Icon name="binder" size={18} />{filedAt(roll) ? <span>Negative: <strong>{filedAt(roll)}, frame {frame?.number ?? '?'}</strong> {roll.binder_note}</span> : <span className="muted">No binder set for this roll. Add it under <a href={`#/rolls/${roll.id}?tab=details`}>Details</a>.</span>}</div>
      <div className="muted small">File <span className="mono">{scan.path.split('/').pop()}</span></div>
      {scan.original_name && <div className="muted small">Originally named <span className="mono">{scan.original_name}</span></div>}
      <div className="row">
        <button type="button" className="small" onClick={() => get(`/api/scans/${scan.id}/exif`, { cache: false }).then((d) => setExif({ label: 'Current file tags', d }))}>Current tags</button>
        {scan.has_original_exif ? <button type="button" className="small" onClick={() => get(`/api/scans/${scan.id}/original-exif`).then((d) => setExif({ label: 'Original EXIF (before write-back)', d }))}>Original EXIF</button> : null}
        {window.glassine?.reveal && <button type="button" className="small" onClick={async () => {
          const st = await get('/api/settings', { cache: false });
          if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${scan.path}`);
        }}>Show in folder</button>}
      </div>
      {exif && <><h3>{exif.label}</h3><pre className="tags">{JSON.stringify(exif.d, null, 1)}</pre></>}
    </div>
  );
}
