import { useEffect, useState } from 'react';

const api = typeof window !== 'undefined' ? window.glassine?.updates : null;

/** Updater state from the desktop app: { state, version, percent, error, current }. null in a browser. */
export function useUpdate() {
  const [u, setU] = useState(null);
  useEffect(() => {
    if (!api) return;
    api.get().then(setU);
    return api.onChange(setU);
  }, []);
  return u;
}

export function UpdateBanner() {
  const u = useUpdate();
  const [later, setLater] = useState(false);
  if (u?.state !== 'ready' || later) return null;
  return (
    <div className="update-banner">
      <span>Glassine {u.version} is ready to install.</span>
      <button className="primary" onClick={() => api.install()}>Restart and update</button>
      <button className="ghost" onClick={() => setLater(true)}>Later</button>
    </div>
  );
}

export function UpdateCard({ auto, onAuto }) {
  const u = useUpdate();
  if (!u) return null;
  const text = {
    off: 'Updates work in the installed app, not in a development copy.',
    idle: '', checking: 'Checking…', none: 'You have the latest version.',
    downloading: `Downloading ${u.version || 'the update'}… ${u.percent != null ? `${Math.round(u.percent)}%` : ''}`,
    available: `Glassine ${u.version} is available.`,
    ready: `Glassine ${u.version} is ready. It installs when you restart the app.`,
    error: u.error,
  }[u.state];
  return (
    <div className="card stack">
      <h2>Updates</h2>
      <div className="row">
        <span className="num">Version {__VERSION__}</span>
        {u.state === 'ready' ? <button className="primary" onClick={() => api.install()}>Restart and update</button>
          : u.state === 'available' ? <button className="primary" onClick={() => api.download()}>Download</button>
            : <button disabled={['off', 'checking', 'downloading'].includes(u.state)} onClick={() => api.check()}>Check for updates</button>}
        <span className={u.state === 'error' ? '' : 'muted'} style={u.state === 'error' ? { color: 'var(--red-ink)' } : undefined}>{text}</span>
      </div>
      <label className="check"><input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} /> Check and download updates automatically</label>
      <p className="muted small" style={{ margin: 0 }}>Updates come from Glassine's releases on GitHub. If an update changes your library's format, Glassine backs the library up first.</p>
    </div>
  );
}
