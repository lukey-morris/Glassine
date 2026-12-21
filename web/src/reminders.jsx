import { get } from './api.js';
import { useLoad } from './ui.jsx';

/** Low stock and expiry reminders. Shows nothing when there's nothing to say. */
export function Reminders() {
  const state = useLoad(() => get('/api/reminders'));
  const list = state.data || [];
  if (!list.length) return null;
  return (
    <div className="card small reminders">
      <div className="row spread"><strong>Reminders</strong><a href="#/settings">Settings</a></div>
      <ul>
        {list.map((r) => (
          <li key={r.key}><span className={`badge ${r.kind === 'expired' ? 'red' : 'amber'}`}>{r.kind === 'low' ? 'Low stock' : r.kind === 'expired' ? 'Expired' : 'Expiring'}</span> {r.text}</li>
        ))}
      </ul>
    </div>
  );
}
