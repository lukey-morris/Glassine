import { useEffect, useState } from 'react';
import { get, post } from './api.js';
import Icon from './icons.jsx';
import { notify } from './toast.jsx';

const connected = (s) => !!(s?.enabled && s.relay.enabled && s.relay.url);

/** Asks the website now, in place of waiting for the next check. */
export function useSyncNow(onStatus) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { received, ...status } = await post('/api/phone/relay/sync');
      onStatus?.(status);
      window.dispatchEvent(new Event('rolls-changed')); // show what arrived
      notify(received ? `Synced. ${received} new from your iPhone.` : 'Synced. Nothing new from your iPhone.');
    } catch (e) { notify(e.message); }
    setBusy(false);
  };
  return [busy, run];
}

/** In the sidebar while cloud sync is on. Over Wi-Fi it's the phone that connects, so there's nothing to press here. */
export default function SyncButton() {
  const [on, setOn] = useState(false);
  const [busy, run] = useSyncNow();
  useEffect(() => {
    const look = () => get('/api/phone', { cache: false }).then((s) => setOn(connected(s)), () => {});
    look();
    window.addEventListener('phone-changed', look);
    return () => window.removeEventListener('phone-changed', look);
  }, []);
  if (!on) return null;
  return (
    <button className="side-btn" disabled={busy} onClick={run} title="Sync with your iPhone now" aria-label="Sync with your iPhone now">
      <Icon name="sync" size={18} /><span>{busy ? 'Syncing…' : 'Sync iPhone'}</span>
    </button>
  );
}
