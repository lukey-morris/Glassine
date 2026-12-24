import { useState } from 'react';
import { get } from './api.js';
import { useWidth, Modal, Empty } from './ui.jsx';
import { filedAt, isAssumed, stockName } from './format.js';
import { Settings as Exposure } from './pages/Logger.jsx';
import { Stars } from './rating.jsx';
import { FrameDate } from './EditDate.jsx';
import { MarkedImage, marksOf } from './Marks.jsx';
import Icon from './icons.jsx';
import { useOwnFormats } from './formats.js';
import { ExtraExposures, exposureExtras } from './Exposures.jsx';

// How film is cut and shown: frames in a strip at full width, frame shape, and the narrowest a frame may get.
const FILM = {
  '35mm': { per: 6, ratio: '3 / 2', min: 130 },
  half_frame: { per: 8, ratio: '3 / 4', min: 90 },
  120: { per: 4, ratio: '1 / 1', min: 150 },
};

/** The roll's scans laid out as cut film in a sleeve. Sheet film is a plain grid. */
export default function ContactSheet({ roll }) {
  const [open, setOpen] = useState(null);
  const [ref, width] = useWidth();
  const [shown, setShown] = useState(() => localStorage.getItem('hideMarks') !== '1');
  const show = (on) => { setShown(on); if (on) localStorage.removeItem('hideMarks'); else localStorage.setItem('hideMarks', '1'); };
  const frames = new Map(roll.frames.map((f) => [f.id, f]));
  if (!roll.scans.length) {
    return <div className="card"><Empty action={<a className="btn primary" href={`#/rolls/${roll.id}?tab=scans`}>Add scans</a>}>No scans yet. Pick the folder they're in and Glassine lays them out here.</Empty></div>;
  }
  // Formats of your own are cut in strips when their frame size is known.
  const own = useOwnFormats().find((f) => f.name === roll.format);
  const film = FILM[roll.format] || (own?.width_mm && own.height_mm ? { per: own.width_mm < 30 ? 8 : 5, ratio: `${own.width_mm} / ${own.height_mm}`, min: 100 } : null);
  const holes = ['35mm', 'half_frame'].includes(roll.format);
  const cols = film && Math.max(2, Math.min(film.per, Math.floor(width / film.min)));
  const strips = film ? Array.from({ length: Math.ceil(roll.scans.length / cols) }, (_, i) => roll.scans.slice(i * cols, (i + 1) * cols)) : [];
  const edge = stockName(roll).toUpperCase();
  const pic = (s, ratio) => (
    <button key={s.id} type="button" onClick={() => setOpen(s)} aria-label={`Frame ${frames.get(s.frame_id)?.number ?? 'not matched'}`}>
      <MarkedImage loading="lazy" src={`/api/files/${s.id}/preview`} alt="" style={{ aspectRatio: ratio }} marks={shown ? marksOf(frames.get(s.frame_id)) : []} />
    </button>
  );
  return (
    <>
      {roll.frames.some((f) => f.marks) && <label className="check marks-switch"><input type="checkbox" checked={shown} onChange={(e) => show(e.target.checked)} /> Show marks from the iPad</label>}
      <section className="sleeve" aria-label="Contact sheet" ref={ref}>
        {width > 0 && film && strips.map((strip) => {
          const grid = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
          const n = (s) => frames.get(s.frame_id)?.number ?? '?';
          return (
            <div key={strip[0].id} className="strip-set">
              <div className="strip">
                <div className="cells" style={grid} aria-hidden="true">{strip.map((s) => <span key={s.id} className="edge"><span>{n(s)}</span>{roll.format === '35mm' && <span style={{ opacity: 0.75 }}>{n(s)}A</span>}</span>)}</div>
                {holes && <div className="holes" />}
                <div className="cells" style={grid}>{strip.map((s) => pic(s, film.ratio))}</div>
                {holes && <div className="holes" />}
                <div className="edge" aria-hidden="true"><span>{edge}</span>{cols > 3 && <span>{edge}</span>}</div>
              </div>
              <div className="strip-caps" style={grid}>{strip.map((s) => <Caption key={s.id} scan={s} f={frames.get(s.frame_id)} />)}</div>
            </div>
          );
        })}
        {!film && (
          <div className="sheet">
            {roll.scans.map((s) => <figure key={s.id}>{pic(s)}<figcaption><strong>Frame {frames.get(s.frame_id)?.number ?? '?'}</strong><Caption scan={s} f={frames.get(s.frame_id)} /></figcaption></figure>)}
          </div>
        )}
      </section>
      {open && <ScanModal roll={roll} scan={open} frame={frames.get(open.frame_id)} marks={shown ? marksOf(frames.get(open.frame_id)) : []} onClose={() => setOpen(null)} />}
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
        {f?.flag === 1 && <Icon name="flag" size={14} label="Pick" />}
        {f?.flag === -1 && <Icon name="x" size={14} label="Reject" />}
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

function ScanModal({ roll, scan, frame, marks, onClose }) {
  const [exif, setExif] = useState(null);
  return (
    <Modal title={`Frame ${frame?.number ?? '?'}`} onClose={onClose}>
      <div className="stack">
        <div className="marked"><MarkedImage src={`/api/files/${scan.id}/preview?size=large`} alt="" style={{ display: 'block', width: '100%', background: 'var(--photo-bg)', borderRadius: 4 }} marks={marks} /></div>
        <div className="row spread"><Stars value={frame?.rating} /><span className="mono small muted">{scan.path.split('/').pop()}</span></div>
        <FrameLine f={frame} />
        <div className="small row"><Icon name="binder" size={18} />{filedAt(roll) ? <span>Negative: <strong>{filedAt(roll)}, frame {frame?.number ?? '?'}</strong> {roll.binder_note}</span> : <span className="muted">No binder set for this roll. Add it under <a href={`#/rolls/${roll.id}?tab=details`}>Details</a>.</span>}</div>
        {scan.original_name && <div className="muted small">Originally named <span className="mono">{scan.original_name}</span></div>}
        <div className="row">
          <button onClick={() => get(`/api/scans/${scan.id}/exif`, { cache: false }).then((d) => setExif({ label: 'Current file tags', d }))}>Current tags</button>
          {window.glassine?.reveal && <button onClick={async () => {
            const st = await get('/api/settings', { cache: false });
            if (st.photos_dir) window.glassine.reveal(`${st.photos_dir}/${scan.path}`);
          }}>Show in folder</button>}
          {scan.has_original_exif ? <button onClick={() => get(`/api/scans/${scan.id}/original-exif`).then((d) => setExif({ label: 'Original EXIF (before write-back)', d }))}>Original EXIF</button> : null}
        </div>
        {exif && <><h3>{exif.label}</h3><pre className="tags">{JSON.stringify(exif.d, null, 1)}</pre></>}
      </div>
    </Modal>
  );
}
