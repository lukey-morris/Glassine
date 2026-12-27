import { useEffect, useState } from 'react';
import { get, post, put, del } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';
import { Qr } from './qr.jsx';
import { useSyncNow } from './SyncButton.jsx';
import { notify } from './toast.jsx';

// SQLite's CURRENT_TIMESTAMP is UTC
const local = (utc) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** Optional sync through a file on the user's own website. Nothing leaves this network while it's off. */
function CloudSync({ relay, run, onStatus }) {
  const [url, setUrl] = useState(relay.url || '');
  const [change, setChange] = useState(!relay.url);
  const [busy, setBusy] = useState(false);
  const [syncing, syncNow] = useSyncNow(onStatus);
  const save = async (body) => { setBusy(true); await run(async () => { const s = await put('/api/phone/relay', body); onStatus(s); if (body.url) { setChange(false); notify('Cloud sync is connected'); } }); setBusy(false); };
  return (
    <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <label className="check">
        <input type="checkbox" checked={relay.enabled} disabled={busy} onChange={(e) => save({ enabled: e.target.checked })} /> Cloud sync
      </label>
      <p className="muted small" style={{ margin: 0 }}>{relay.enabled
        ? 'Your phone and this computer leave encrypted messages for each other on your own website. Scans stay on this computer.'
        : 'Off. Your phone and this computer only sync on the same Wi-Fi. Turn it on to keep them in step from anywhere, through a website of your own.'}</p>
      {relay.enabled && !change && (
        <div className="row spread">
          <span className="small" style={{ overflowWrap: 'anywhere' }}>{relay.url}<br /><span className="muted">{relay.checked_at ? `Checked ${new Date(relay.checked_at).toLocaleTimeString([], { timeStyle: 'short' })}` : 'Checking…'}</span></span>
          <span className="row"><button onClick={() => setChange(true)}>Change</button><button className="primary" disabled={syncing} onClick={syncNow}>{syncing ? 'Syncing…' : 'Sync now'}</button></span>
        </div>
      )}
      {relay.enabled && change && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save({ url }); }}>
          <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>Save the website file. It's made for this computer, so don't share it.</li>
            <li>Upload it to your website, for example with your host's file manager into public_html. It needs https and PHP 8 or later.</li>
            <li>Enter its address here and connect.</li>
          </ol>
          <div><button type="button" onClick={() => window.location.assign('/api/phone/relay/file')}>Save the website file</button></div>
          <label>Address<input value={url} required placeholder="https://example.com/glassine-relay.php" onChange={(e) => setUrl(e.target.value)} /></label>
          <div className="row">
            <button className="primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
            {relay.url && <button type="button" onClick={() => { setUrl(relay.url); setChange(false); }}>Cancel</button>}
          </div>
        </form>
      )}
      {relay.enabled && !change && relay.error && <ErrorBox error={new Error(relay.error)} />}
      {relay.enabled && !change && !relay.error && <p className="muted small" style={{ margin: 0 }}>Open Glassine on your phone once on the same Wi-Fi as this computer, and it will start using this too.</p>}
    </div>
  );
}

/** Settings card: turn on syncing with the iPhone app, pair a phone, remove one. */
export default function PhoneCard() {
  const [s, setS] = useState(null);
  const [pairing, setPairing] = useState(null); // { url, expires_at, known: device ids before pairing }
  const [removing, setRemoving] = useState(null);
  const [error, setError] = useState(null);
  const run = async (fn) => { setError(null); try { await fn(); } catch (e) { setError(e); } };
  useEffect(() => { run(async () => setS(await get('/api/phone', { cache: false }))); }, []);

  useEffect(() => { if (s) window.dispatchEvent(new Event('phone-changed')); }, [s?.enabled, s?.relay.enabled, s?.relay.url]); // for the button on the top line
  // Its last check happens in the background.
  const watching = !!(s?.enabled && s.relay.enabled && s.relay.url);
  useEffect(() => {
    if (!watching) return undefined;
    const t = setInterval(async () => { const now = await get('/api/phone', { cache: false }).catch(() => null); if (now) setS(now); }, 10000);
    return () => clearInterval(t);
  }, [watching]);

  const show = () => run(async () => { setPairing({ ...await post('/api/phone/pair'), known: s.devices.map((d) => d.id) }); });
  // The phone does the pairing, so watch for it to appear.
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(async () => {
      const now = await get('/api/phone', { cache: false }).catch(() => null);
      const made = now?.devices.find((d) => !pairing.known.includes(d.id));
      if (made) { setS(now); notify(`${made.name} is paired`); setPairing(null); }
      else if (Date.now() > new Date(pairing.expires_at)) setPairing((p) => p && { ...p, expired: true });
    }, 1500);
    return () => clearInterval(t);
  }, [pairing]);

  return (
    <div className="card stack">
      <h2>iPhone and iPad</h2>
      <p className="muted small" style={{ margin: 0 }}>Optional. Leave this off to use Glassine on this computer only. Turn it on to log shots on your iPhone or iPad and sync them here on the same Wi-Fi, encrypted and on your own network. An iPad also gets smaller copies of your scans, so you can mark up contact sheets.</p>
      {s && (
        <label className="check">
          <input type="checkbox" checked={s.enabled} onChange={(e) => { const enabled = e.target.checked; run(async () => setS(await put('/api/phone', { enabled }))); }} /> Sync with the Glassine app for iPhone and iPad
        </label>
      )}
      <ErrorBox error={error || (s?.enabled && s.error ? new Error(`Sync couldn't start. ${s.error}`) : null)} />
      {s?.enabled && s.running && (
        <>
          {s.devices.map((d) => (
            <div key={d.id} className="row spread">
              <span>{d.name} <span className="muted small">{d.last_seen ? `last synced ${local(d.last_seen)}` : `paired ${local(d.paired_at)}`}</span></span>
              <button className="danger" onClick={() => setRemoving(d)}>Remove</button>
            </div>
          ))}
          <div><button className={s.devices.length ? '' : 'primary'} onClick={show}>Pair an iPhone or iPad</button></div>
          <p className="muted small" style={{ margin: 0 }}>If your computer asks whether Glassine can accept incoming connections, choose Allow. Reference photos from the phone are kept in Glassine's own folder and aren't part of its backups.</p>
          <CloudSync relay={s.relay} run={run} onStatus={setS} />
        </>
      )}
      {pairing && (
        <Modal title="Pair an iPhone or iPad" onClose={() => setPairing(null)}>
          {pairing.expired ? (
            <div className="stack"><p style={{ margin: 0 }}>That code has expired.</p><button className="primary" onClick={show}>Show a new code</button></div>
          ) : (
            <div className="stack" style={{ alignItems: 'center' }}>
              <p style={{ margin: 0 }}>Open Glassine on your iPhone or iPad and scan this code. It works once, for 10 minutes.</p>
              <Qr text={pairing.url} style={{ width: '100%', maxWidth: 320, margin: '0 auto' }} />
            </div>
          )}
        </Modal>
      )}
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>It can't sync until you pair it again. Shots already synced stay here, and any still waiting on the phone stay there.</p>
            <button className="danger" onClick={() => run(async () => { setS(await del(`/api/phone/devices/${removing.id}`)); setRemoving(null); })}>Remove</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
