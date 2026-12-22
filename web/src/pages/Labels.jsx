import { useState } from 'react';
import { get } from '../api.js';
import { useLoad, Loading, ErrorBox, PageHead, Empty } from '../ui.jsx';
import { stockName, date, filedAt } from '../format.js';
import { LabelSheets, TEMPLATES, perSheet } from '../labels.jsx';
import { exportPage } from './Print.jsx';

export default function Labels({ query }) {
  const rolls = useLoad(async () => (await get('/api/rolls')).filter((r) => r.code));
  const [ids, setIds] = useState(() => (query.ids || '').split(',').filter(Boolean).map(Number));
  const [template, setTemplate] = useState(() => (TEMPLATES[localStorage.getItem('labelTemplate')] ? localStorage.getItem('labelTemplate') : 'L7160'));
  const [start, setStart] = useState(1);
  const [outline, setOutline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const t = TEMPLATES[template];
  const first = Math.min(Math.max(1, Number(start) || 1), perSheet(t));
  const save = async () => {
    setBusy(true); setError(null); setSaved(null);
    try {
      setSaved(await exportPage(`/print/labels?template=${template}&start=${first}&outline=${outline ? 1 : 0}&ids=${ids.join(',')}`, { name: `Glassine-labels-${date(new Date().toISOString())}` }));
    } catch (e) { setError(e); }
    setBusy(false);
  };
  return (
    <div className="page">
      <PageHead title="Sleeve labels" />
      <p className="muted" style={{ margin: 0, maxWidth: 720 }}>Each label has the roll's code and a QR code. To open a roll later, use <strong>Scan a label</strong> on the Rolls or Search page and hold the sleeve up to your computer's camera.</p>
      <Loading state={rolls}>
        {(list) => list.length === 0 ? <div className="card"><Empty icon="tag" action={<a className="btn primary" href="#/">Load a roll</a>}>Rolls get a code when you load them. Load one to print its label.</Empty></div> : (
          <div className="label-grid">
            <div className="stack">
              <div className="card stack">
                <label>Label sheet
                  <select value={template} onChange={(e) => { setTemplate(e.target.value); localStorage.setItem('labelTemplate', e.target.value); }}>
                    {Object.entries(TEMPLATES).map(([k, x]) => <option key={k} value={k}>{x.name}</option>)}
                  </select>
                </label>
                <label>Start at label (for a part-used sheet)<input type="number" min="1" max={perSheet(t)} value={start} onChange={(e) => setStart(e.target.value)} /></label>
                <label className="check"><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} /> Print outlines, to cut labels from plain paper</label>
                <ErrorBox error={error} />
                {saved && <div className="row"><span className="badge green">Saved</span><button className="small" onClick={() => window.glassine.reveal(saved)}>Show in folder</button></div>}
                <button className="primary" disabled={busy || !ids.length} onClick={save}>{busy ? 'Making the PDF…' : `${window.glassine?.exportPage ? 'Save' : 'Open'} ${ids.length} label${ids.length === 1 ? '' : 's'}${window.glassine?.exportPage ? ' as PDF' : ' to print'}`}</button>
                <p className="muted small" style={{ margin: 0 }}>Print at 100% or “Actual size”, not “Fit to page”, so labels line up.</p>
              </div>
              <div className="card" style={{ maxHeight: 420, overflow: 'auto' }}>
                <label className="check small"><input type="checkbox" checked={ids.length === list.length} onChange={(e) => setIds(e.target.checked ? list.map((r) => r.id) : [])} /> All {list.length} rolls</label>
                {list.map((r) => (
                  <label key={r.id} className="check" style={{ minHeight: 40 }}>
                    <input type="checkbox" checked={ids.includes(r.id)} onChange={(e) => setIds(e.target.checked ? list.filter((x) => x.id === r.id || ids.includes(x.id)).map((x) => x.id) : ids.filter((x) => x !== r.id))} />
                    <span className="mono">{r.code}</span> {stockName(r)} <span className="muted small">{filedAt(r)}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="label-preview" aria-label="Preview">
              <LabelSheets template={t} start={first} outline={outline} rolls={ids.map((i) => list.find((r) => r.id === i)).filter(Boolean)} />
            </div>
          </div>
        )}
      </Loading>
    </div>
  );
}
