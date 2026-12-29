// Beside the contact sheet: what's known about the selected photos, and changing it.
import { useEffect, useRef, useState } from 'react';
import { get, post } from './api.js';
import { useLoad, ErrorBox, Skeleton } from './ui.jsx';
import { filedAt, plural, when } from './format.js';
import { pic } from './pictures.js';
import { Stars, FlagButtons } from './rating.jsx';
import { FrameDate } from './EditDate.jsx';
import { SavedLocation } from './FrameLocation.jsx';
import PlaceInput from './PlaceInput.jsx';
import GearPicker from './picker.jsx';
import BulkEdit from './BulkEdit.jsx';

export default function SheetPanel({ roll, scans, frames, reload, onRate, onEdit, onClear }) {
  if (!scans.length) return <p className="muted">Click photos to select them. Shift-click selects everything in between.</p>;
  const chosen = [...new Set(scans.map((s) => s.frame_id))].map((id) => frames.get(id)).filter(Boolean);
  const one = scans.length === 1 ? scans[0] : null, f = one && chosen[0];
  const shared = (k) => (chosen.every((x) => x[k] === chosen[0][k]) ? chosen[0]?.[k] : null);
  return (
    <div className="stack">
      {one && <img className="panel-preview" src={pic(one.id)} alt="" />}
      <div>
        <div className="row spread" style={{ flexWrap: 'nowrap' }}><h3>{one ? `Frame ${f?.number ?? '?'}` : `${scans.length} photos selected`}</h3><button type="button" onClick={onClear}>Clear</button></div>
        {one && <div className="mono small muted" style={{ overflowWrap: 'anywhere' }}>{one.path.split('/').pop()}</div>}
      </div>
      {chosen.length > 0 && <div><Stars value={shared('rating')} onChange={(rating) => onRate({ rating })} /><FlagButtons value={shared('flag')} onChange={(flag) => onRate({ flag })} /></div>}
      {f && (
        <div className="exposure">
          {[['Aperture', f.aperture && `f/${f.aperture}`], ['Shutter', f.shutter], ['ISO', roll.shot_iso || roll.box_iso]].map(([k, v]) => <div key={k}><span className="lbl">{k}</span><strong>{v || '–'}</strong></div>)}
        </div>
      )}
      <button type="button" className="primary" onClick={() => onEdit(scans)}>{one ? 'Edit photo' : 'Edit these photos'}</button>
      {one && (
        <div className="small muted">
          {f?.notes && <div style={{ color: 'var(--text)' }}>{f.notes}</div>}
          {f && <div>Taken <FrameDate id={f.id} value={f.taken_at} /></div>}
          {f?.filter && <div>Filter: {f.filter}</div>}
          {f && filedAt(roll) && <div>Negative: {filedAt(roll)}, frame {f.number}</div>}
          <div>{one.exif_written_at ? `Metadata written ${when(one.exif_written_at)}` : 'Metadata not written to the file yet'}</div>
        </div>
      )}
      {f && <SavedLocation frame={f} others={roll.frames.filter((x) => x.id !== f.id)} start={roll} written={!!one.exif_written_at} />}
      {chosen.length > 0
        ? <FrameFields roll={roll} scans={scans} chosen={chosen} reload={reload} />
        : <p className="muted small">{one ? "This scan isn't" : "These scans aren't"} matched to a frame. <a href={`#/rolls/${roll.id}?tab=scans`}>Match in Scans</a></p>}
      <p className="muted small">Camera and film belong to the whole roll. <a href={`#/rolls/${roll.id}?tab=details`}>Change them in Details</a></p>
    </div>
  );
}

function FrameFields({ roll, scans, chosen, reload }) {
  const gear = useLoad(() => get('/api/lenses'));
  const same = (k) => (chosen.every((f) => (f[k] ?? '') === (chosen[0][k] ?? '')) ? chosen[0][k] ?? '' : null); // null: they differ
  const [v, setV] = useState(() => ({ lens_id: same('lens_id'), location: same('location') }));
  const [dirty, setDirty] = useState({});
  const place = same('location');
  useEffect(() => { if (!dirty.location) setV((x) => ({ ...x, location: place })); }, [place]); // eslint-disable-line react-hooks/exhaustive-deps -- it can change with Change location
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState(false);
  const form = useRef(null);
  if (gear.error) return <ErrorBox error={gear.error} />;
  if (!gear.data) return <Skeleton />;
  const lensName = (id) => gear.data.find((l) => l.id === id)?.name;
  const rollLens = roll.lens_name || lensName(roll.camera?.default_lens_id);
  const change = (o) => { setV((x) => ({ ...x, ...o })); setStatus(null); };
  const save = async (write) => {
    if (!form.current.reportValidity()) return; // e.g. a lens typed but not added yet
    setBusy(true); setError(null); setStatus(null);
    try {
      const set = {};
      if (dirty.lens_id) set.lens_id = v.lens_id ? Number(v.lens_id) : null;
      if (dirty.location) set.location = v.location || null;
      if (Object.keys(set).length) await post('/api/frames/bulk', { frame_ids: chosen.map((f) => f.id), set, place: dirty.location && v.place ? v.place : undefined });
      setDirty({});
      let msg = 'Saved. Write to files to update the images.';
      if (write) {
        const w = await post(`/api/rolls/${roll.id}/exif/write`, { scan_ids: scans.map((s) => s.id) });
        msg = `Saved and wrote ${plural(w.ok, 'file')}${w.failed ? `, ${w.failed} failed: ${w.results.find((x) => !x.ok)?.error}` : ''}.`;
      }
      setStatus(msg);
      reload();
    } catch (e) { setError(e); }
    setBusy(false);
  };
  return (
    <>
      <form ref={form} className="stack" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <div className="panel-form">
          <GearPicker label="Lens" kind="lenses" list={gear.data} onAdded={(l) => gear.setData((d) => [...d, l])} value={v.lens_id} empty={v.lens_id === null ? 'Mixed' : rollLens ? `Roll lens (${rollLens})` : 'Roll lens'}
            onChange={(lens_id) => { change({ lens_id }); setDirty((d) => ({ ...d, lens_id: true })); }} />
          <PlaceInput label="Location" value={v.location} placeholder={v.location === null ? 'Mixed' : roll.location ? `Roll: ${roll.location}` : undefined}
            onChange={(location, p) => { change({ location, place: p && { lat: p.lat, lng: p.lng } }); setDirty((d) => ({ ...d, location: true })); }} />
          <button type="button" onClick={() => setBulk(true)}>Date, filters and notes</button>
        </div>
        <ErrorBox error={error} />
        {status && <div className="muted small" role="status">{status}</div>}
        <div className="row">
          <button type="submit" disabled={busy}>Save</button>
          <button type="button" className="primary grow" disabled={busy} onClick={() => save(true)} title="Save, then write camera, lens, film and location into the selected image files">
            {busy ? 'Working…' : `Save and write ${scans.length === 1 ? 'file' : `${scans.length} files`}`}
          </button>
        </div>
      </form>
      {bulk && <BulkEdit frameIds={chosen.map((f) => f.id)} lenses={gear.data} onClose={() => setBulk(false)} onDone={() => { setBulk(false); reload(); }} />}
    </>
  );
}
