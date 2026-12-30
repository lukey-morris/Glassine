import { useEffect, useState } from 'react';
import { get, post } from './api.js';
import Icon from './icons.jsx';
import { notify } from './toast.jsx';

const connected = (s) => !!(s?.enabled && s.relay.enabled && s.relay.url);

/** The same for Sync between all devices. */
function useGroupSync() {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { received } = await post('/api/group/sync');
      if (received) window.dispatchEvent(new Event('rolls-changed'));
      notify(received ? 'Synced. There was something new.' : 'Synced. Nothing new.');
    } catch (e) { notify(e.message); }
    setBusy(false);
  };
  return [busy, run];
}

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

/** On the top line while Sync or cloud sync is on. Over Wi-Fi it's the phone that connects, so there's nothing to press here. */
export default function SyncButton() {
  const [on, setOn] = useState(false);
  const [all, setAll] = useState(false);
  const phone = useSyncNow(), group = useGroupSync();
  const [busy, run] = all ? group : phone;
  useEffect(() => {
    const look = () => {
      get('/api/phone', { cache: false }).then((s) => setOn(connected(s)), () => {});
      get('/api/group', { cache: false }).then((s) => setAll(s.on), () => {});
    };
    look();
    window.addEventListener('phone-changed', look);
    return () => window.removeEventListener('phone-changed', look);
  }, []);
  if (!on && !all) return null;
  const label = all ? 'Sync your devices now' : 'Sync with your iPhone now';
  return (
    <button disabled={busy} onClick={run} title={label} aria-label={label}>
      <Icon name="sync" size={18} /><span>{busy ? 'Syncing…' : all ? 'Sync' : 'Sync iPhone'}</span>
    </button>
  );
}
