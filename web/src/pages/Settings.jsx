import { useState } from 'react';
import { START_PAGES, startPage, setStartPage } from '../router.js';
import { get, post, put } from '../api.js';
import { ErrorBox, Modal, useLoad, Loading } from '../ui.jsx';
import PhoneCard from '../PhoneCard.jsx';
import SyncCard from '../SyncCard.jsx';
import { UpdateCard } from '../updates.jsx';
import { currency, when, plural } from '../format.js';
import { themePref, setThemePref, ACCENTS, accentPref, setAccent } from '../theme.js';

const desktop = typeof window !== 'undefined' && !!window.glassine?.desktop;

export default function Settings({ firstRun, onSaved }) {
  const state = useLoad(() => get('/api/settings', { cache: false }));
  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <h1>{firstRun ? 'Welcome to Glassine' : 'Settings'}</h1>
      {firstRun && (
        <p style={{ margin: 0 }}>Choose the folder where your scans live. Each roll should have its own subfolder inside it,
          for example <span className="mono">Film/2026/2026-014_Portra400/</span>. You can change this later.</p>
      )}
      <Loading state={state}>
        {(s) => <SettingsForm s={s} reload={state.reload} onSaved={onSaved} />}
      </Loading>
    </div>
  );
}

function SettingsForm({ s, reload, onSaved }) {
  const [dir, setDir] = useState(s.photos_dir || '');
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [cur, setCur] = useState(currency());

  const save = async (value = dir) => {
    setError(null); setSaved(false);
    try { await put('/api/settings', { photos_dir: value }); setSaved(true); reload(); onSaved?.(); }
    catch (e) { setError(e); }
  };
  const pick = async () => {
    const p = await window.glassine.pickFolder(dir || undefined);
    if (p) { setDir(p); save(p); }
  };

  return (
    <>
      <div className="card stack">
        <h2>Photos folder</h2>
        {s.photos_dir_locked ? (
          <p className="mono">{s.photos_dir} <span className="muted small">(set by PHOTOS_DIR)</span></p>
        ) : (
          <>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input className="mono" value={dir} placeholder="/Users/you/Pictures/Film" onChange={(e) => setDir(e.target.value)} />
              {desktop && <button className="primary" onClick={pick}>Choose</button>}
              {(!desktop || dir !== (s.photos_dir || '')) && <button onClick={() => save()}>Save</button>}
            </div>
            {s.photos_dir && !s.photos_dir_exists && (
              <div className="notice">This folder can't be found. If it's on an external drive or NAS, connect it, or choose another folder.</div>
            )}
          </>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          Glassine reads the roll folders and, when you write metadata, updates the scan files in place.
          Scans are stored relative to this folder, so you can move the whole library and just point Glassine at the new place.
        </p>
        <ErrorBox error={error} />
        {saved && <span className="badge green">Saved</span>}
      </div>

      {!onSaved && <Backups />}
      {!onSaved && <SyncCard />}
      {!onSaved && <PhoneCard />}
      {!onSaved && <RemindersCard s={s} />}
      {!onSaved && <UpdateCard auto={!!s.auto_update} onAuto={async (on) => { await put('/api/settings', { auto_update: on ? 1 : 0 }); reload(); }} />}

      <Appearance />

      <div className="card stack">
        <h2>Prices</h2>
        <label style={{ maxWidth: 160 }}>Currency (ISO code)
          <input value={cur} maxLength={3} onChange={(e) => setCur(e.target.value.toUpperCase())}
            onBlur={() => { if (/^[A-Z]{3}$/.test(cur)) localStorage.setItem('currency', cur); }} />
        </label>
      </div>

      <div className="card stack small">
        <h2>About</h2>
        <div className="num">Version {__VERSION__}</div>
        <div>ExifTool: {s.exiftool ? <span className="badge green">{s.exiftool}</span> : <span className="badge red">not found</span>}</div>
        {!s.exiftool && <p className="muted" style={{ margin: 0 }}>Metadata write-back needs ExifTool. The Mac app bundles it; in development install it with <span className="mono">brew install exiftool</span>.</p>}
        <div className="muted">Library database: <span className="mono">{s.data_dir}</span></div>
        {!onSaved && <div className="muted">Glassine is free. If it's saved you some time, you can <a href="https://ko-fi.com/lukeymorris" target="_blank" rel="noreferrer">support it on Ko-fi</a>.</div>}
      </div>
    </>
  );
}

const KIND = { daily: 'Daily', manual: 'Made by you', 'before-update': 'Before an update', 'before-restore': 'Before a restore' };
const size = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`);

function Backups() {
  const state = useLoad(() => get('/api/backups', { cache: false }));
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true); setError(null);
    try { state.setData(await fn()); } catch (e) { setError(e); }
    setBusy(false);
  };
  const pick = async () => {
    const dir = await window.glassine.pickFolder(state.data.dir, 'Choose where to keep backups');
    if (dir) run(() => put('/api/backups/folder', { dir }));
  };
  const restore = async () => {
    setBusy(true); setError(null);
    try { await post('/api/backups/restore', { name: asking.name }); location.reload(); }
    catch (e) { setError(e); setAsking(null); setBusy(false); }
  };
  return (
    <div className="card stack">
      <h2>Backups</h2>
      <p className="muted small" style={{ margin: 0 }}>Glassine copies your library every day it's open and keeps the last 30 days. A backup holds your rolls, notes, ratings and the
        original EXIF of your scans. It doesn't include the photos themselves.</p>
      <Loading state={state}>
        {(d) => (
          <>
            {d.error && <div className="notice">{d.error}</div>}
            <div className="small">Kept in <span className="mono">{d.dir}</span></div>
            {!d.custom && <p className="muted small" style={{ margin: 0 }}>That's on the same disk as your library. To be safe if the disk fails, choose a folder in iCloud Drive or on a NAS.</p>}
            <div className="row">
              <button className="primary" disabled={busy} onClick={() => run(() => post('/api/backups'))}>Back up now</button>
              {desktop && <button disabled={busy} onClick={pick}>Change folder</button>}
              {d.custom && <button disabled={busy} onClick={() => run(() => put('/api/backups/folder', { dir: null }))}>Use the app's own folder</button>}
              {desktop && d.backups[0] && <button onClick={() => window.glassine.reveal(`${d.backups[0].dir}/${d.backups[0].name}`)}>Show in folder</button>}
            </div>
            <table>
              <tbody>
                {(all ? d.backups : d.backups.slice(0, 5)).map((b) => (
                  <tr key={b.dir + b.name}><td>{when(b.at)}</td><td className="small muted">{KIND[b.kind]}</td><td className="small muted">{size(b.bytes)}</td>
                    <td style={{ textAlign: 'right' }}><button className="small" disabled={busy} onClick={() => setAsking(b)}>Restore</button></td></tr>
                ))}
              </tbody>
            </table>
            {!all && d.backups.length > 5 && <button className="ghost small" onClick={() => setAll(true)}>Show all {d.backups.length}</button>}
          </>
        )}
      </Loading>
      <ErrorBox error={error} />
      {asking && (
        <Modal title="Restore this backup?" onClose={() => setAsking(null)}>
          <p>Your library goes back to how it was on {when(asking.at)}. Rolls, frames, notes and ratings added since then are removed from Glassine. Your photo files aren't touched.</p>
          <p>The library as it is now is backed up first, so you can undo this. If Sync is on, it's turned off on this computer. When you turn it on again, what your other devices logged since comes back.</p>
          <button className="primary big" disabled={busy} onClick={restore}>{busy ? 'Restoring…' : 'Restore'}</button>
        </Modal>
      )}
    </div>
  );
}

function RemindersCard({ s }) {
  const [v, setV] = useState({ low_stock_at: s.low_stock_at, expiry_days: s.expiry_days, notify: s.notify });
  const [error, setError] = useState(null);
  const hidden = useLoad(() => get('/api/reminders/hidden'));
  const count = hidden.data?.count;
  const showAgain = async () => { setError(null); try { await post('/api/reminders/hide', {}); hidden.reload(); } catch (e) { setError(e); } };
  const save = async (o) => { setError(null); try { await put('/api/settings', o); } catch (e) { setError(e); } };
  const num = (k, label) => (
    <label>{label}<input type="number" min="0" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={() => save({ [k]: v[k] })} /></label>
  );
  return (
    <div className="card stack">
      <h2>Reminders</h2>
      <div className="form-grid">
        {num('low_stock_at', 'Film is low at this many rolls')}
        {num('expiry_days', 'Days before film expires')}
      </div>
      {desktop && <label className="check"><input type="checkbox" checked={!!v.notify} onChange={(e) => { const n = e.target.checked ? 1 : 0; setV({ ...v, notify: n }); save({ notify: n }); }} /> Also show a notification when there's something new</label>}
      <p className="muted small" style={{ margin: 0 }}>0 turns a reminder off. Low stock covers film you've shot before. Set a different number for one film under <a href="#/gear?tab=stocks">Gear → Film stocks</a>.</p>
      {count > 0 && <div className="row spread"><span className="small">{plural(count, 'reminder')} marked as not needed</span><button onClick={showAgain}>Show again</button></div>}
      <ErrorBox error={error} />
    </div>
  );
}

function Appearance() {
  const [pref, setPref] = useState(themePref);
  const [accent, setAcc] = useState(accentPref);
  const [start, setStart] = useState(startPage);
  const choose = (p) => { setThemePref(p); setPref(p); };
  return (
    <div className="card stack">
      <h2>Appearance</h2>
      <div className="seg" role="radiogroup" aria-label="Theme">
        {[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => (
          <button key={k} role="radio" aria-checked={pref === k} className={pref === k ? 'on' : ''} onClick={() => choose(k)}>{l}</button>
        ))}
      </div>
      <div className="swatches" role="radiogroup" aria-label="Accent colour">
        {ACCENTS.map(([k, l, hex]) => (
          <button key={k} role="radio" aria-checked={accent === k} className={accent === k ? 'on' : ''} onClick={() => { setAccent(k); setAcc(k); }}>
            <span className="swatch" style={{ background: hex }} />{l}
          </button>
        ))}
      </div>
      <p className="muted small" style={{ margin: 0 }}>System follows your computer's light or dark setting. The button at the right of the top line switches quickly. The accent colour marks what's selected and what needs you.</p>
      <label style={{ maxWidth: 260 }}>Start page
        <select value={start} onChange={(e) => { setStartPage(e.target.value); setStart(e.target.value); }}>
          {START_PAGES.map(([to, l]) => <option key={to} value={to}>{l}</option>)}
        </select>
      </label>
      <p className="muted small" style={{ margin: 0 }}>Glassine opens on this page. Clicking the logo comes here too.</p>
    </div>
  );
}
