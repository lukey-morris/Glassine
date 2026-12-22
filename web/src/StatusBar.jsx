import { useEffect, useRef, useState } from 'react';
import { get } from './api.js';
import Icon from './icons.jsx';
import { useUpdate } from './updates.jsx';

/** What the app is busy with: running jobs, and ones that ended while we were watching. */
function useActivity() {
  const [jobs, setJobs] = useState([]);
  const [ended, setEnded] = useState([]);
  useEffect(() => {
    let timer, live = true;
    const running = new Set(), told = new Set();
    let first = true;
    const look = async () => {
      clearTimeout(timer);
      let list = [];
      try { list = await get('/api/activity', { cache: false }); } catch { /* offline: ask again later */ }
      if (!live) return;
      const now = list.filter((j) => j.state === 'running');
      now.forEach((j) => running.add(j.id));
      for (const j of list) {
        if (j.state === 'running' || told.has(j.id)) continue;
        told.add(j.id);
        if (first || !(running.has(j.id) || j.result)) continue; // quick jobs come and go without a word
        const problem = j.state === 'failed' || j.result?.failed?.length > 0;
        setEnded((e) => [...e, { ...j, problem }]);
        if (!problem) setTimeout(() => live && setEnded((e) => e.filter((x) => x.id !== j.id)), 6000);
        if (j.result) window.dispatchEvent(new Event('rolls-changed'));
      }
      first = false;
      setJobs(now);
      timer = setTimeout(look, now.length ? 700 : 2500);
    };
    // Something was just sent to the server, so there may be news.
    const soon = () => { clearTimeout(timer); timer = setTimeout(look, 200); };
    window.addEventListener('activity', soon);
    look();
    return () => { live = false; clearTimeout(timer); window.removeEventListener('activity', soon); };
  }, []);
  return { jobs, ended, dismiss: (id) => setEnded((e) => e.filter((x) => x.id !== id)) };
}

export default function StatusBar({ onShown }) {
  const { jobs, ended, dismiss } = useActivity();
  const update = useUpdate();
  const [open, setOpen] = useState(false);
  const all = [...jobs];
  if (update?.state === 'downloading') all.push({ id: 'update', label: `Downloading Glassine ${update.version || 'update'}`, done: Math.round(update.percent || 0), total: 100, percent: true });
  const last = ended.findLast((x) => x.problem || x.result) ?? ended.at(-1); // how an import went matters more than what followed it
  const shown = all.length > 0 || !!last;
  const tell = useRef(onShown);
  tell.current = onShown;
  useEffect(() => { tell.current(shown); }, [shown]);
  useEffect(() => { if (!last?.problem) setOpen(false); }, [last]);
  if (!shown) return null;
  const job = all[0];
  const failed = last?.result?.failed || [];
  return (
    <div className="status-bar" role="status">
      {open && failed.length > 0 && <div className="status-detail">{failed.map((f) => <div key={f.name}><strong>{f.name}</strong> <span className="muted">{f.error}</span></div>)}</div>}
      <div className="status-line">
        {job && (
          <>
            <span className="status-label">{job.label}</span>
            {job.total ? <progress value={Math.min(job.done, job.total)} max={job.total} aria-label={job.label} /> : <progress aria-label={job.label} />}
            <span className="muted num">{job.percent ? `${job.done}%` : job.total ? `${Math.min(job.done, job.total)} of ${job.total}` : job.done ? `${job.done} done` : ''}</span>
            {job.detail && <span className="muted status-more">{job.detail}</span>}
            {all.length > 1 && <span className="muted">and {all.length - 1} more</span>}
          </>
        )}
        {last && (
          <span className="status-end">
            <Icon name={last.problem ? 'alert' : 'check'} size={18} /><span>{last.state === 'failed' && !last.result ? `${last.label} stopped: ` : ''}{last.detail || `${last.label}: done`}</span>
            {failed.length > 0 && <button className="linkish" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'See why'}</button>}
            {last.problem && <button className="icon-btn ghost" onClick={() => dismiss(last.id)} aria-label="Dismiss"><Icon name="x" size={16} /></button>}
          </span>
        )}
      </div>
    </div>
  );
}
