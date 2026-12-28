// Pages made for paper, and the dialog that saves them. The desktop app opens these in a hidden
// window and turns them into a PDF or image; in a browser they open in a tab to print.
import { useEffect, useRef, useState } from 'react';
import { get } from '../api.js';
import { useLoad, Modal, ErrorBox } from '../ui.jsx';
import { pic } from '../pictures.js';
import { exposureExtras, exposureLine } from '../Exposures.jsx';
import { MarkedImage, marksOf } from '../Marks.jsx';
import { stockName, isoLabel, date, dateTime, filedAt, isAssumed, formatLabel } from '../format.js';
import { match } from '../router.js';
import { Qr, rollLink } from '../qr.jsx';
import { LabelSheets, TEMPLATES } from '../labels.jsx';

/** Tell the desktop app the page is complete once every image has loaded (or failed). */
function useReady(ready, ref) {
  useEffect(() => {
    if (!ready) return;
    const imgs = [...ref.current.querySelectorAll('img')];
    Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))))
      .then(() => new Promise((r) => { setTimeout(r, 100); })) // marks are drawn once their image has loaded
      .then(() => document.fonts.ready).then(() => { window.__printReady = true; });
  }, [ready, ref]);
}

export default function PrintPage({ path, query }) {
  useEffect(() => { document.documentElement.classList.add('paper'); return () => document.documentElement.classList.remove('paper'); }, []);
  const contact = match('/print/contact/:id', path);
  if (contact) return <ContactPage id={contact.id} query={query} />;
  if (path === '/print/labels') return <LabelsPage query={query} />;
  return <p>Not found</p>;
}

function Failed({ error }) {
  useEffect(() => { window.__printError = error.message; }, [error]);
  return <ErrorBox error={error} />;
}

function LabelsPage({ query }) {
  const ref = useRef();
  const rolls = useLoad(() => get('/api/rolls'));
  useReady(!!rolls.data, ref);
  if (rolls.error) return <Failed error={rolls.error} />;
  const byId = new Map((rolls.data || []).map((r) => [String(r.id), r]));
  const t = TEMPLATES[query.template] || TEMPLATES.L7160;
  return (
    <div ref={ref}>
      <style>{`@page { size: ${t.page[0]}mm ${t.page[1]}mm; margin: 0 }`}</style>
      <LabelSheets template={t} start={Number(query.start) || 1} outline={query.outline === '1'} rolls={(query.ids || '').split(',').map((i) => byId.get(i)).filter(Boolean)} />
    </div>
  );
}

function ContactPage({ id, query }) {
  const ref = useRef();
  const state = useLoad(() => get(`/api/rolls/${id}`), [id]);
  useReady(!!state.data, ref);
  if (state.error) return <Failed error={state.error} />;
  return (
    <div ref={ref} className={`contact ${query.as === 'image' ? 'as-image' : ''}`}>
      <style>{'@page { size: A4; margin: 10mm }'}</style>
      {state.data && <Contact roll={state.data} cols={Number(query.cols) || 4} settings={query.settings !== '0'} notes={query.notes !== '0'} marks={query.marks !== '0'} />}
    </div>
  );
}

function Contact({ roll, cols, settings, notes, marks }) {
  // One scan per frame, the finished version if there is one.
  const order = { final: 0, inverted: 1, raw_scan: 2 };
  const scans = new Map();
  for (const s of [...roll.scans].sort((a, b) => order[a.kind] - order[b.kind])) if (!scans.has(s.frame_id)) scans.set(s.frame_id, s);
  const facts = [
    ['Camera', roll.camera_names || roll.camera_name], ['Lens', roll.lens_name], ['Loaded', date(roll.loaded_on)], ['Finished', date(roll.finished_on)],
    ['Developed', [date(roll.returned_on), roll.lab].filter(Boolean).join(', ')], ['Scanned', [date(roll.scanned_on), roll.scanned_by].filter(Boolean).join(', ')],
    ['Location', roll.location], ['Negatives', [filedAt(roll), roll.binder_note].filter(Boolean).join('. ')], ['Development', roll.dev_notes], ['Scan setup', roll.scan_setup], ['Notes', roll.notes],
  ].filter(([, v]) => v);
  return (
    <>
      <header className="contact-head">
        <div>
          <h1>{roll.code || 'No code'} <span>{stockName(roll)}</span></h1>
          <div className="contact-sub">{isoLabel(roll)} · {formatLabel(roll.format)} · {roll.frames.length} frame{roll.frames.length === 1 ? '' : 's'}</div>
          <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt> <dd>{v}</dd></div>)}</dl>
        </div>
        {roll.code && <Qr text={rollLink(roll.code)} style={{ width: '26mm', height: '26mm', flex: 'none' }} />}
      </header>
      <div className={`contact-grid c${cols} ${scans.size ? '' : 'no-scans'}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {roll.frames.map((f) => {
          const s = scans.get(f.id);
          return (
            <figure key={f.id}>
              {scans.size > 0 && <div className="contact-img">{s ? <MarkedImage src={pic(s.id, 'print')} alt="" marks={marks ? marksOf(f, s) : []} paper /> : <span>No scan</span>}</div>}
              <figcaption>
                <div className="contact-n"><strong>{f.number}</strong>{f.flag === 1 && ' ⚑'} {f.rating > 0 && '★'.repeat(f.rating)}</div>
                {settings && (
                  <div>{[f.aperture && `${isAssumed(f, 'aperture') ? '~' : ''}f/${f.aperture}`, f.shutter && `${isAssumed(f, 'shutter') ? '~' : ''}${f.shutter}`,
                    f.exposure_comp ? `${f.exposure_comp > 0 ? '+' : ''}${(+f.exposure_comp).toFixed(1)} EV` : null, f.lens_name, exposureExtras(f), f.filter, f.location, dateTime(f.taken_at).replace(/-/g, '\u2011').replace(' ', '\u00a0')].filter(Boolean).join(' · ')}</div>
                )}
                {settings && f.exposures?.map((e, i) => <div key={e.client_id}>Exposure {i + 2}: {exposureLine(e)}</div>)}
                {notes && f.notes && <div className="contact-note">{f.notes}</div>}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {settings && roll.frames.some((f) => /aperture|shutter/.test(f.assumed || '')) && <footer className="contact-foot">~ carried over by Quick Shot, not confirmed</footer>}
    </>
  );
}

/** Save a print page as a file (desktop), or open it to print (browser). Resolves to the saved path or null. */
export async function exportPage(path, { name, format = 'pdf' }) {
  if (window.glassine?.exportPage) return window.glassine.exportPage({ path, name, format });
  window.open(`${location.pathname}#${path}`, '_blank');
  return null;
}

const fileSafe = (s) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-');

export function ExportSheet({ roll, onClose }) {
  const [v, setV] = useState(() => ({ cols: '4', settings: true, notes: true, marks: true, ...JSON.parse(localStorage.getItem('contactSheet') || '{}') }));
  const [busy, setBusy] = useState(null);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const set = (o) => { const n = { ...v, ...o }; setV(n); localStorage.setItem('contactSheet', JSON.stringify(n)); };
  const run = async (format) => {
    setBusy(format); setError(null); setSaved(null);
    try {
      const p = await exportPage(`/print/contact/${roll.id}?cols=${v.cols}&settings=${v.settings ? 1 : 0}&notes=${v.notes ? 1 : 0}&marks=${v.marks ? 1 : 0}${format === 'jpg' ? '&as=image' : ''}`,
        { name: fileSafe(`${roll.code || 'roll'}_${roll.stock_name}_contact-sheet`), format });
      setSaved(p);
    } catch (e) { setError(new Error(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))); }
    setBusy(null);
  };
  return (
    <Modal title="Export contact sheet" onClose={onClose}>
      <div className="stack">
        <label>Size
          <select value={v.cols} onChange={(e) => set({ cols: e.target.value })}>
            <option value="3">Large, 3 across</option>
            <option value="4">Medium, 4 across</option>
            <option value="6">Small, 6 across (36 frames on one page, if notes are short)</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={v.notes} onChange={(e) => set({ notes: e.target.checked })} /> Shot notes under each frame</label>
        <label className="check"><input type="checkbox" checked={v.settings} onChange={(e) => set({ settings: e.target.checked })} /> Lens, aperture, shutter, place and date</label>
        {roll.frames?.some((f) => f.marks) && <label className="check"><input type="checkbox" checked={v.marks} onChange={(e) => set({ marks: e.target.checked })} /> Marks from your tablet</label>}
        <p className="muted small" style={{ margin: 0 }}>The top of the sheet has the roll's film, camera, development and binder details, and a QR code that opens the roll in Glassine.</p>
        <ErrorBox error={error} />
        {saved && <div className="row"><span className="badge green">Saved</span><span className="mono small">{saved}</span><button className="small" onClick={() => window.glassine.reveal(saved)}>Show in folder</button></div>}
        <div className="row">
          <button className="primary grow" disabled={!!busy} onClick={() => run('pdf')}>{busy === 'pdf' ? 'Making the PDF…' : window.glassine?.exportPage ? 'Save as PDF (A4)' : 'Open to print'}</button>
          {window.glassine?.exportPage && <button className="grow" disabled={!!busy} onClick={() => run('jpg')}>{busy === 'jpg' ? 'Making the image…' : 'Save as image'}</button>}
        </div>
      </div>
    </Modal>
  );
}
