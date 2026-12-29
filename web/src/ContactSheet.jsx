import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, post } from './api.js';
import { useWidth, Empty, ErrorBox } from './ui.jsx';
import { filedAt, isAssumed, plural, stockName } from './format.js';
import { Settings as Exposure } from './pages/Logger.jsx';
import { FrameDate } from './EditDate.jsx';
import { MarkedImage, marksOf } from './Marks.jsx';
import Icon from './icons.jsx';
import { SavedLocation } from './FrameLocation.jsx';
import Viewer from './Viewer.jsx';
import Editor from './Editor.jsx';
import { editCount, pic } from './pictures.js';
import Glass from './Glass.jsx';
import { Pencil, Stars, ratingKey } from './rating.jsx';
import SheetPanel from './SheetPanel.jsx';
import { dialogOpen } from './motion.js';
import { useOwnFormats } from './formats.js';
import { ExtraExposures, exposureExtras } from './Exposures.jsx';

// How film is cut and shown: frames in a strip at full width, frame shape, and the narrowest a frame may get.
const FILM = {
  '35mm': { per: 6, ratio: '3 / 2', min: 130 },
  half_frame: { per: 8, ratio: '3 / 4', min: 90 },
  120: { per: 4, ratio: '1 / 1', min: 150 },
};

const titleOf = (roll, s) => { const f = roll.frames.find((x) => x.id === s.frame_id); return f ? `Frame ${f.number}` : s.path.split('/').pop(); };

const flagged = (f, flag) => !flag || (flag === 'none' ? !f?.flag : f?.flag === Number(flag));

/** The roll's scans laid out as cut film in a sleeve. Sheet film is a plain grid. */
export default function ContactSheet({ roll, reload }) {
  const [open, setOpen] = useState(null); // the scan the viewer shows, by id
  const [rated, setRated] = useState({}); // stars and flags just given, by frame id, ahead of the server
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // { frames, index } for the Edit screen
  const [ref, width] = useWidth();
  const [shown, setShown] = useState(() => localStorage.getItem('hideMarks') !== '1');
  const [glass, setGlass] = useState(() => localStorage.getItem('loupe') === '1');
  const [picking, setPicking] = useState(false); // choosing photos, so a click selects
  const [sel, setSel] = useState([]); // selected scan ids
  const anchor = useRef(null), stay = useRef(null), was = useRef(0), wrap = useRef(null);
  const [filter, setFilter] = useState({ stars: 0, flag: '' });
  const [writing, setWriting] = useState(null); // null | 'busy' | result text
  const show = (on) => { setShown(on); if (on) localStorage.removeItem('hideMarks'); else localStorage.setItem('hideMarks', '1'); };
  const frames = useMemo(() => new Map(roll.frames.map((f) => [f.id, { ...f, ...rated[f.id] }])), [roll, rated]);
  const frameOf = (s) => frames.get(s.frame_id);
  // The scans the filter leaves. The others fade, so the strips stay whole.
  const left = useMemo(() => roll.scans.filter((s) => (frames.get(s.frame_id)?.rating || 0) >= filter.stars && flagged(frames.get(s.frame_id), filter.flag)), [roll, frames, filter]);
  const leftIds = useMemo(() => new Set(left.map((s) => s.id)), [left]);
  const selecting = picking || sel.length > 0;
  const looking = open != null || !!editing;

  // The film gets narrower beside the panel, and may be cut differently, so keep the photo that was clicked where it was.
  useLayoutEffect(() => {
    if (!selecting) { wrap.current?.style.removeProperty('min-height'); return; }
    if (!stay.current) return;
    const { id, top, height } = stay.current;
    wrap.current.style.minHeight = `${height}px`; // or near the bottom of the page there'd be too little left to scroll
    const now = document.querySelector(`[data-scan="${id}"]`)?.getBoundingClientRect();
    if (!now) return;
    const panel = wrap.current.querySelector('.sheet-panel'), over = getComputedStyle(panel).position === 'fixed'; // in a small window it lies over the page
    const room = over ? panel.getBoundingClientRect().top - now.height - 12 : Infinity;
    const by = now.top - Math.min(top, room), from = window.scrollY;
    window.scrollBy(0, by);
    const short = by - (window.scrollY - from); // the page ended first
    if (short > 1) { wrap.current.style.minHeight = `${wrap.current.offsetHeight + short}px`; window.scrollBy(0, short); }
  }, [selecting, width]);
  // A filter can hide what was selected or open.
  useEffect(() => {
    setSel((s) => (s.every((id) => leftIds.has(id)) ? s : s.filter((id) => leftIds.has(id))));
    setOpen((o) => (o == null || leftIds.has(o) ? o : left[Math.min(was.current, left.length - 1)]?.id ?? null));
  }, [left, leftIds]);

  const choose = (e, id) => {
    const el = document.querySelector(`[data-scan="${id}"]`);
    if (!selecting) stay.current = { id, top: el.getBoundingClientRect().top, height: wrap.current.offsetHeight };
    if (!selecting) setTimeout(() => { stay.current = null; }, 300);
    const from = left.findIndex((s) => s.id === anchor.current), to = left.findIndex((s) => s.id === id);
    if (e.shiftKey && from >= 0) {
      const run = left.slice(Math.min(from, to), Math.max(from, to) + 1).map((s) => s.id);
      setSel((s) => [...new Set([...s, ...run])]);
    } else {
      if (sel.length === 1 && sel[0] === id) setPicking(false); // the last one, so back to the whole sheet
      setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
      anchor.current = id;
    }
  };
  const stop = () => { setSel([]); setPicking(false); anchor.current = null; };
  const rate = async (ids, change) => {
    const frameIds = [...new Set(roll.scans.filter((s) => ids.includes(s.id) && s.frame_id).map((s) => s.frame_id))];
    if (!frameIds.length) return;
    setError(null); setWriting(null);
    setRated((r) => ({ ...r, ...Object.fromEntries(frameIds.map((id) => [id, { ...r[id], ...change }])) }));
    try { await post('/api/frames/bulk', { frame_ids: frameIds, set: change }); }
    catch (e) { setError(e); setRated((r) => Object.fromEntries(Object.entries(r).filter(([id]) => !frameIds.includes(Number(id))))); }
    reload();
  };
  const pending = roll.scans.filter((s) => s.rating_pending);
  const writeRatings = async () => {
    setWriting('busy'); setError(null);
    try {
      const r = await post('/api/scans/write-ratings', { scan_ids: pending.map((s) => s.id) });
      setWriting(r.failed ? null : `Wrote ${plural(r.ok, 'file')}`);
      if (r.failed) setError(new Error(`${plural(r.failed, 'file')} couldn't be written: ${r.results.find((x) => !x.ok).error}`));
    } catch (e) { setWriting(null); setError(e); }
    reload();
  };

  useEffect(() => {
    const k = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || looking || dialogOpen()) return; // the viewer has its own keys
      if ((e.metaKey || e.ctrlKey) && e.key === 'a' && left.length) { e.preventDefault(); setPicking(true); setSel(left.map((s) => s.id)); return; }
      if (!selecting) return;
      if (e.key === 'Escape') { stop(); return; }
      const change = ratingKey(e);
      if (change && sel.length) { e.preventDefault(); rate(sel, change); return; }
      if (sel.length === 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        const next = left[left.findIndex((s) => s.id === sel[0]) + (e.key === 'ArrowRight' ? 1 : -1)];
        e.preventDefault();
        if (next) { setSel([next.id]); anchor.current = next.id; document.querySelector(`[data-scan="${next.id}"]`)?.focus(); }
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }); // re-bound every render so it always sees the current selection

  // Formats of your own are cut in strips when their frame size is known.
  const own = useOwnFormats().find((f) => f.name === roll.format);
  if (!roll.scans.length) {
    return <div className="bed"><Empty icon="loupe" action={<a className="btn primary" href={`#/rolls/${roll.id}?tab=scans`}>Add scans</a>}>No scans yet. Pick the folder they're in and Glassine lays them out here.</Empty></div>;
  }
  const film = FILM[roll.format] || (own?.width_mm && own.height_mm ? { per: own.width_mm < 30 ? 8 : 5, ratio: `${own.width_mm} / ${own.height_mm}`, min: 100 } : null);
  const holes = ['35mm', 'half_frame'].includes(roll.format);
  const cols = film && Math.max(2, Math.min(film.per, Math.floor(width / film.min)));
  const strips = film ? Array.from({ length: Math.ceil(roll.scans.length / cols) }, (_, i) => roll.scans.slice(i * cols, (i + 1) * cols)) : [];
  const edge = stockName(roll).toUpperCase();
  const using = glass && !selecting; // under the loupe there's no aiming at a tick
  const click = (e, s) => { if (selecting || e.shiftKey || e.metaKey || e.ctrlKey || e.target.closest('.tick')) choose(e, s.id); else setOpen(s.id); };
  const cell = (s, ratio) => {
    const f = frameOf(s), on = sel.includes(s.id);
    return (
      <button key={s.id} type="button" data-scan={s.id} className={on ? 'on' : ''} disabled={!leftIds.has(s.id)} aria-pressed={selecting ? on : undefined} onClick={(e) => click(e, s)} aria-label={`Frame ${f?.number ?? 'not matched'}`}>
        <MarkedImage loading="lazy" src={pic(s.id)} alt="" style={{ aspectRatio: ratio }} marks={shown ? marksOf(f, s) : []} />
        <Pencil flag={f?.flag} />
        {!using && <span className="tick" title="Select"><Icon name="check" size={18} /></span>}
      </button>
    );
  };
  // A frame rated out of the filter while it's open makes way for the next one.
  const found = left.findIndex((s) => s.id === open), at = open == null ? -1 : found < 0 ? Math.min(was.current, left.length - 1) : found;
  if (at >= 0) was.current = at;
  const scan = left[at], frame = scan && frameOf(scan);
  const edit = (scans, id) => setEditing({ frames: scans.map((s) => ({ id: s.id, path: s.path, edit: s.edit, title: titleOf(roll, s) })), index: Math.max(0, scans.findIndex((s) => s.id === id)) });
  return (
    <>
      <div className="row spread sheet-tools">
        <div className="row">
          <div className="seg" role="group" aria-label="Show">
            {[['', 'All'], ['1', 'Picks'], ['none', 'Unflagged'], ['-1', 'Rejects']].map(([k, l]) => (
              <button key={k} type="button" className={filter.flag === k ? 'on' : ''} aria-pressed={filter.flag === k} onClick={() => setFilter({ ...filter, flag: k })}>{l} {roll.scans.filter((s) => flagged(frameOf(s), k)).length}</button>
            ))}
          </div>
          <select className={`pill-select ${filter.stars ? 'set' : ''}`} aria-label="Rating" value={filter.stars} onChange={(e) => { setFilter({ ...filter, stars: Number(e.target.value) }); e.target.blur(); }}>
            <option value="0">Any rating</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{plural(n, 'star')}{n < 5 ? ' and up' : ''}</option>)}
          </select>
        </div>
        <div className="row">
          {roll.frames.some((f) => f.marks) && <label className="check"><input type="checkbox" checked={shown} onChange={(e) => show(e.target.checked)} /> Show marks from your tablet</label>}
          {pending.length > 0 && <button type="button" disabled={writing === 'busy'} onClick={writeRatings} title="Writes only the stars and flags; every other tag stays as it is">{writing === 'busy' ? 'Writing…' : `Write ratings to ${plural(pending.length, 'file')}`}</button>}
          {writing && writing !== 'busy' && <span className="muted small" role="status">{writing}</span>}
          {selecting
            ? <button type="button" onClick={() => { setPicking(true); setSel(left.map((s) => s.id)); }}>Select all</button>
            : <button type="button" className="loupe-switch" aria-pressed={glass} onClick={() => { setGlass(!glass); localStorage.setItem('loupe', glass ? '0' : '1'); }}><Icon name="loupe" />{glass ? 'Put loupe away' : 'Use loupe'}</button>}
          <button type="button" onClick={() => (selecting ? stop() : setPicking(true))}>{selecting ? 'Done' : 'Select'}</button>
        </div>
      </div>
      {!scan && <ErrorBox error={error} />}
      {!left.length && <p className="row">No photos match this filter. <button type="button" onClick={() => setFilter({ stars: 0, flag: '' })}>Show all</button></p>}
      <div className={`sheet-wrap ${selecting ? 'open' : ''}`} ref={wrap}>
      <Glass on={using && !looking} large={(id) => pic(id, 'large')}>
      <section className="sleeve" aria-label="Contact sheet" ref={ref}>
        {width > 0 && film && strips.map((strip) => {
          const grid = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
          const n = (s) => frameOf(s)?.number ?? '?';
          return (
            <div key={strip[0].id} className="strip-set">
              <div className="strip">
                <div className="cells" style={grid} aria-hidden="true">{strip.map((s) => <span key={s.id} className="edge"><span>{n(s)}</span>{roll.format === '35mm' && <span style={{ opacity: 0.75 }}>{n(s)}A</span>}</span>)}</div>
                {holes && <div className="holes" />}
                <div className="cells" style={grid}>{strip.map((s) => cell(s, film.ratio))}</div>
                {holes && <div className="holes" />}
                <div className="edge" aria-hidden="true"><span>{edge}</span>{cols > 3 && <span>{edge}</span>}</div>
              </div>
              <div className="strip-caps" style={grid}>{strip.map((s) => <Caption key={s.id} scan={s} f={frameOf(s)} />)}</div>
            </div>
          );
        })}
        {!film && (
          <div className="sheet">
            {roll.scans.map((s) => <figure key={s.id}>{cell(s)}<figcaption><strong>Frame {frameOf(s)?.number ?? '?'}</strong><Caption scan={s} f={frameOf(s)} /></figcaption></figure>)}
          </div>
        )}
      </section>
      </Glass>
      {selecting && (
        <aside className="sheet-panel" aria-label="Selected photos">
          <SheetPanel key={sel.join()} roll={roll} scans={roll.scans.filter((s) => sel.includes(s.id))} frames={frames} reload={reload}
            onRate={(change) => rate(sel, change)} onEdit={(scans) => edit(scans, scans[0].id)} onClear={stop} />
        </aside>
      )}
      </div>
      {scan && (
        <Viewer items={left.map((s) => ({ key: `${s.id} ${editCount(s.id)}`, src: pic(s.id, 'large'), thumb: pic(s.id), alt: `Frame ${frameOf(s)?.number ?? 'not matched'}`, marks: shown ? marksOf(frameOf(s), s) : [] }))}
          index={at} onIndex={(i) => { setError(null); setOpen(left[i].id); }} onClose={() => setOpen(null)} thumbOf={(i) => left[i] && document.querySelector(`[data-scan="${left[i].id}"] img`)}
          title={`Frame ${frame?.number ?? '?'}`} caption={[frame?.aperture && `f/${frame.aperture}`, frame?.shutter, frame?.location].filter(Boolean).join(' · ')}
          rating={frame?.rating} flag={frame?.flag} onRate={frame ? (change) => rate([scan.id], change) : null} onEdit={() => edit(left, scan.id)} error={error}>
          <ScanDetails key={scan.id} roll={roll} scan={scan} frame={frame} />
        </Viewer>
      )}
      {editing && <Editor frames={editing.frames} index={editing.index} onClose={async (i, changed) => { if (changed) await reload(); setOpen((o) => (o == null ? o : editing.frames[i].id)); setEditing(null); }} />}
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
