import { useEffect, useState } from 'react';
import { get, post, put, del } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';
import { Qr } from './qr.jsx';

// SQLite's CURRENT_TIMESTAMP is UTC
const local = (utc) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** Settings card: turn on syncing with the iPhone app, pair a phone, remove one. */
export default function PhoneCard() {
  const [s, setS] = useState(null);
  const [pairing, setPairing] = useState(null); // { url, expires_at, known: device ids before pairing }
  const [paired, setPaired] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [error, setError] = useState(null);
  const run = async (fn) => { setError(null); try { await fn(); } catch (e) { setError(e); } };
  useEffect(() => { run(async () => setS(await get('/api/phone', { cache: false }))); }, []);

  const show = () => run(async () => { setPaired(null); setPairing({ ...await post('/api/phone/pair'), known: s.devices.map((d) => d.id) }); });
  // The phone does the pairing, so watch for it to appear.
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(async () => {
      const now = await get('/api/phone', { cache: false }).catch(() => null);
      const made = now?.devices.find((d) => !pairing.known.includes(d.id));
      if (made) { setS(now); setPaired(made.name); setPairing(null); }
      else if (Date.now() > new Date(pairing.expires_at)) setPairing((p) => p && { ...p, expired: true });
    }, 1500);
    return () => clearInterval(t);
  }, [pairing]);

  return (
    <div className="card stack">
      <h2>iPhone</h2>
      <p className="muted small" style={{ margin: 0 }}>Log shots on your iPhone and sync them here when both are on the same Wi-Fi. The connection is encrypted and stays on your own network.</p>
      {s && (
        <label className="check">
          <input type="checkbox" checked={s.enabled} onChange={(e) => { const enabled = e.target.checked; run(async () => setS(await put('/api/phone', { enabled }))); }} /> Sync with the Glassine iPhone app
        </label>
      )}
      <ErrorBox error={error || (s?.enabled && s.error ? new Error(`Sync couldn't start. ${s.error}`) : null)} />
      {paired && <p style={{ margin: 0 }} role="status">{paired} is paired.</p>}
      {s?.enabled && s.running && (
        <>
          {s.devices.map((d) => (
            <div key={d.id} className="row spread">
              <span>{d.name} <span className="muted small">{d.last_seen ? `last synced ${local(d.last_seen)}` : `paired ${local(d.paired_at)}`}</span></span>
              <button onClick={() => setRemoving(d)}>Remove</button>
            </div>
          ))}
          <div><button className={s.devices.length ? '' : 'primary'} onClick={show}>Pair an iPhone</button></div>
          <p className="muted small" style={{ margin: 0 }}>If your computer asks whether Glassine can accept incoming connections, choose Allow. Reference photos from the phone are kept in Glassine's own folder and aren't part of its backups.</p>
        </>
      )}
      {pairing && (
        <Modal title="Pair an iPhone" onClose={() => setPairing(null)}>
          {pairing.expired ? (
            <div className="stack"><p style={{ margin: 0 }}>That code has expired.</p><button className="primary" onClick={show}>Show a new code</button></div>
          ) : (
            <div className="stack" style={{ alignItems: 'center' }}>
              <p style={{ margin: 0 }}>Open Glassine on your iPhone and scan this code. It works once, for 10 minutes.</p>
              <Qr text={pairing.url} style={{ width: '100%', maxWidth: 320 }} />
            </div>
          )}
        </Modal>
      )}
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>It can't sync until you pair it again. Shots already synced stay here, and any still waiting on the phone stay there.</p>
            <button className="primary" onClick={() => run(async () => { setS(await del(`/api/phone/devices/${removing.id}`)); setRemoving(null); })}>Remove</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
