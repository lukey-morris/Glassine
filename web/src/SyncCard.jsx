import { useEffect, useState } from 'react';
import { get, post, put, del } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';
import { Qr } from './qr.jsx';
import { plural } from './format.js';
import { notify } from './toast.jsx';

const load = () => get('/api/group', { cache: false });
const time = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const amount = (n) => `${plural(n.rolls, 'roll')} and ${plural(n.shots, 'shot')}`;

/** Settings card: one log on every device, through iCloud, the user's own website, or both. */
export default function SyncCard() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(null); // { how: the request, look: what's there }
  const [website, setWebsite] = useState(false);
  const [code, setCode] = useState(null); // { url, known: device ids before }
  const [paste, setPaste] = useState(null);
  const [leaving, setLeaving] = useState(null); // 'icloud', 'web' or a device
  const run = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } setBusy(false); };

  useEffect(() => {
    const look = () => load().then(setS, () => {});
    look();
    const t = setInterval(look, code ? 3000 : 10000);
    return () => clearInterval(t);
  }, [code]);
  useEffect(() => { if (s) window.dispatchEvent(new Event('phone-changed')); }, [s?.on]); // for the button on the top line
  useEffect(() => {
    const made = code && s?.devices.find((d) => !code.known.includes(d.id));
    if (made) { notify(`${made.name || 'Your device'} has joined`); setCode(null); }
  }, [code, s]);

  // Shows what's there first. With nothing there, there's nothing to ask.
  const begin = (how) => run(async () => {
    const look = how.web ? { devices: [] } : await post('/api/group/look', how);
    if (look.devices.length) { setPaste(null); setJoining({ how, look }); } else await turnOn(how);
  });
  const turnOn = async (how) => {
    const now = await post('/api/group/on', how);
    setS(now); setJoining(null); setPaste(null); setWebsite(false);
    window.dispatchEvent(new Event('rolls-changed'));
    notify('Sync is on');
  };
  const stop = () => run(async () => {
    setS(typeof leaving === 'string' ? await post('/api/group/off', { icloud: leaving === 'icloud', web: leaving === 'web' }) : await del(`/api/group/devices/${leaving.id}`));
    setLeaving(null);
  });
  const invite = () => run(async () => { setCode({ ...await post('/api/group/invite'), known: s.devices.map((d) => d.id) }); });
  const last = typeof leaving === 'string' && !(leaving === 'icloud' ? s.web : s.icloud);

  if (!s) return null;
  return (
    <div className="card stack">
      <h2>Sync</h2>
      <p className="muted small" style={{ margin: 0 }}>{s.on
        ? 'Every device keeps the whole log, so each works on its own and offline. Scans, edits and their folders stay on this computer.'
        : 'Optional. Keep one film log on your iPhone, iPad, Android and computers. Every device keeps the whole log, and none has to be on for the others to sync. Scans, edits and their folders stay on this computer.'}</p>
      <ErrorBox error={error || (s.error ? new Error(s.error) : null)} />
      {s.on && s.devices.map((d) => (
        <div key={d.id} className="row spread">
          <span>{d.name || 'A device'} <span className="muted small">{d.me ? 'this computer' : d.seen_at ? `last change ${time(d.seen_at)}` : 'not heard from yet'}</span></span>
          {!d.me && <button className="danger" onClick={() => setLeaving(d)}>Remove</button>}
        </div>
      ))}
      <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        {(s.icloud_available || s.icloud) && (
          <div className="row spread">
            <span>iCloud <span className="muted small">for iPhone, iPad and Mac</span></span>
            {s.icloud ? <button onClick={() => setLeaving('icloud')}>Turn off</button> : <button className={s.on ? '' : 'primary'} disabled={busy} onClick={() => begin({ icloud: true })}>Turn on</button>}
          </div>
        )}
        <div className="row spread">
          <span style={{ overflowWrap: 'anywhere' }}>Your own website <span className="muted small">{s.web ?? 'for every device, with Android, Windows and Linux'}</span></span>
          {s.web ? <button onClick={() => setLeaving('web')}>Turn off</button>
            : <span className="row"><button disabled={busy} onClick={() => setPaste('')}>Join with a code</button><button className={s.on || s.icloud_available ? '' : 'primary'} disabled={busy} onClick={() => (s.website ? begin({ web: true }) : setWebsite(true))}>Turn on</button></span>}
        </div>
        {s.web && <div><button className={s.devices.length > 1 ? '' : 'primary'} disabled={busy} onClick={invite}>Add a device</button></div>}
        {s.icloud && <p className="muted small" style={{ margin: 0 }}>On your iPhone, iPad or other Mac, open Glassine, then Settings and Sync, and turn on iCloud. It has to use the same Apple Account.</p>}
      </div>

      {website && (
        <Modal title="Sync through your website" onClose={() => setWebsite(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); const url = e.target.url.value; run(async () => { setS(await put('/api/group/website', { url })); await turnOn({ web: true }); }); }}>
            <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
              <li>Save the website file. It's made for you, so don't share it.</li>
              <li>Upload it to your website, for example with your host's file manager into public_html. It needs https and PHP 8 or later.</li>
              <li>Enter its address here and connect.</li>
            </ol>
            <div><button type="button" onClick={() => window.location.assign('/api/phone/relay/file')}>Save the website file</button></div>
            <label>Address<input name="url" required placeholder="https://example.com/glassine-relay.php" /></label>
            <p className="muted small" style={{ margin: 0 }}>Everything is encrypted before it leaves this computer, so your website can't read it.</p>
            <ErrorBox error={error} />
            <button className="primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
          </form>
        </Modal>
      )}
      {paste !== null && (
        <Modal title="Join with a code" onClose={() => setPaste(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); begin({ link: paste }); }}>
            <p style={{ margin: 0 }}>On a device that already syncs, open Settings, then Sync, and choose Add a device. Copy the code there and paste it here.</p>
            <label>Code<input value={paste} required autoFocus placeholder="glassine://share?…" onChange={(e) => setPaste(e.target.value)} /></label>
            <ErrorBox error={error} />
            <button className="primary" disabled={busy}>{busy ? 'Looking…' : 'Continue'}</button>
          </form>
        </Modal>
      )}
      {joining && (
        <Modal title="Join these logs?" onClose={() => setJoining(null)}>
          <div className="stack">
            <div>This computer has {amount(joining.look.here)}.<br />{joining.look.devices.filter(Boolean).join(', ') || 'Your other devices'} {joining.look.devices.length === 1 ? 'has' : 'have'} {amount(joining.look.there)}.</div>
            <p className="muted small" style={{ margin: 0 }}>Cameras, lenses and films with the same name are joined into one. Rolls are never joined or dropped. Glassine makes a backup first.</p>
            <ErrorBox error={error} />
            <button className="primary" disabled={busy} onClick={() => run(() => turnOn(joining.how))}>{busy ? 'Joining…' : 'Back up and join'}</button>
          </div>
        </Modal>
      )}
      {code && (
        <Modal title="Add a device" onClose={() => setCode(null)}>
          <div className="stack" style={{ alignItems: 'center' }}>
            <p style={{ margin: 0 }}>On an iPhone, iPad or Android device, open Glassine, then Settings and Sync, and scan this code. On another computer, choose Join with a code. It works once, for a day.</p>
            <Qr text={code.url} style={{ width: '100%', maxWidth: 320, margin: '0 auto' }} />
            <div style={{ width: '100%', textAlign: 'center' }}><button onClick={() => navigator.clipboard.writeText(code.url).then(() => notify('Copied'))}>Copy the code</button></div>
            <p className="muted small" style={{ margin: 0 }}>Whoever has this code can read your log, so only use it on your own devices.</p>
          </div>
        </Modal>
      )}
      {leaving && (
        <Modal title={typeof leaving === 'string' ? `Turn off ${leaving === 'icloud' ? 'iCloud' : 'your website'}?` : `Remove ${leaving.name || 'this device'}?`} onClose={() => setLeaving(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>{typeof leaving !== 'string' ? 'It stops syncing the next time it\'s open. Everything logged so far stays on it, and here.'
              : last ? 'Everything stays on this computer, and on your other devices. New shots won\'t go between them.' : 'This computer keeps syncing the other way.'}</p>
            <button className="danger" disabled={busy} onClick={stop}>{typeof leaving === 'string' ? 'Turn off' : 'Remove'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Refreshes what's on screen when something arrives, and asks the user to look at frames that were renumbered. */
export function SyncNews() {
  const [check, setCheck] = useState([]);
  useEffect(() => {
    let news = null;
    const look = () => load().then((s) => {
      if (news !== null && s.on && s.news !== news) window.dispatchEvent(new Event('rolls-changed'));
      news = s.on ? s.news : null;
      setCheck(s.check);
    }, () => {});
    look();
    const t = setInterval(look, 5000);
    return () => clearInterval(t);
  }, []);
  const [first] = check;
  if (!first) return null;
  const done = async () => { setCheck(check.slice(1)); await post('/api/group/checked', { roll: first.id }).catch(() => {}); };
  return (
    <div className="notice row spread" role="status" style={{ margin: '12px 20px 0' }}>
      <span>Two devices logged the same frame number on roll {first.code || 'without a code'}. Both shots are kept, in the order they were taken. Check frames {first.frames[0]} to {first.frames.at(-1)}.</span>
      <span className="row"><a href={`#/rolls/${first.id}`}>Open the roll</a><button onClick={done}>They're right</button></span>
    </div>
  );
}
