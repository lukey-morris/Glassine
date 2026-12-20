import { useState } from 'react';
import { get } from '../api.js';
import { ErrorBox, useLoad, Loading } from '../ui.jsx';
import { currency } from '../format.js';
import { themePref, setThemePref, ACCENTS, accentPref, setAccent } from '../theme.js';

const desktop = typeof window !== 'undefined' && !!window.glassine?.desktop;

async function put(url, body) {
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}

export default function Settings({ firstRun, onSaved }) {
  const state = useLoad(() => get('/api/settings', { cache: false }));
  return (
    <div className="stack" style={{ maxWidth: 680 }}>
      <h1>{firstRun ? 'Welcome to Glassine' : 'Settings'}</h1>
      {firstRun && (
        <p>Choose the folder where your scans live. Each roll should have its own subfolder inside it,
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
              {desktop && <button className="primary" onClick={pick}>Choose…</button>}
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

      <Appearance />

      <div className="card stack">
        <h2>Prices</h2>
        <label>Currency (ISO code)
          <input value={cur} maxLength={3} style={{ maxWidth: 120 }} onChange={(e) => setCur(e.target.value.toUpperCase())}
            onBlur={() => { if (/^[A-Z]{3}$/.test(cur)) localStorage.setItem('currency', cur); }} />
        </label>
      </div>

      <div className="card stack small">
        <h2>About</h2>
        <div>ExifTool: {s.exiftool ? <span className="badge green">{s.exiftool}</span> : <span className="badge red">not found</span>}</div>
        {!s.exiftool && <p className="muted" style={{ margin: 0 }}>Metadata write-back needs ExifTool. The Mac app bundles it; in development install it with <span className="mono">brew install exiftool</span>.</p>}
        <div className="muted">Library database: <span className="mono">{s.data_dir}</span> (back up <span className="mono">glassine.db</span>)</div>
      </div>
    </>
  );
}

function Appearance() {
  const [pref, setPref] = useState(themePref);
  const [accent, setAcc] = useState(accentPref);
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
      <p className="muted small" style={{ margin: 0 }}>System follows your computer's light or dark setting. The ☀︎/☾ button in the top bar switches quickly. The accent colour is used for buttons, highlights and selections.</p>
    </div>
  );
}
