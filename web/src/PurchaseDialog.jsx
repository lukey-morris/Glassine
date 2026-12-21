import { useState } from 'react';
import { get, post } from './api.js';
import BarcodeScanner from './BarcodeScanner.jsx';
import { useLoad, Loading, Modal, ErrorBox, Fields } from './ui.jsx';
import { FORMATS, FORMAT_LABEL, todayLocal, toCents } from './format.js';

const DEFAULT_EXPOSURES = { '35mm': 36, '120': 10, sheet: 1, half_frame: 72 };

const plural = (n) => `${n} roll${n === 1 ? '' : 's'}`;

/** Add film to stock by hand, or by scanning the box it came in. preset: { stock_id, format } to start from. */
export default function PurchaseDialog({ scan, preset, onClose, onAdded }) {
  const stocks = useLoad(() => get('/api/stocks'));
  const [v, setV] = useState({ format: '35mm', exposures: '36', qty: '1', purchased_on: todayLocal(), storage: 'fridge',
    ...(preset && { stock_id: preset.stock_id, format: preset.format, exposures: String(DEFAULT_EXPOSURES[preset.format] ?? '') }) });
  const [scanning, setScanning] = useState(scan);
  const [box, setBox] = useState(null); // { code, known } once a box is scanned
  const [added, setAdded] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const onChange = (nv) => {
    if (nv.format !== v.format) nv.exposures = String(DEFAULT_EXPOSURES[nv.format] ?? '');
    setV(nv);
  };
  const found = ({ code, film }) => {
    setAdded(null); setError(null);
    setBox({ code, known: !!film });
    setV((old) => ({ ...old, qty: '1', pack: String(film?.pack ?? 1),
      ...(film ? { stock_id: film.stock_id, format: film.format, exposures: String(film.exposures ?? '') } : { stock_id: '' }) }));
    setScanning(false);
  };
  const rolls = (Number(v.qty) || 0) * (box ? Number(v.pack) || 0 : 1);
  const submit = async (e) => {
    e.preventDefault();
    const another = e.nativeEvent.submitter?.value === 'another';
    setError(null); setBusy(true);
    try {
      await post('/api/rolls/purchase', {
        stock_id: Number(v.stock_id), format: v.format, exposures: v.exposures ? Number(v.exposures) : null,
        qty: rolls, purchased_on: v.purchased_on || null, supplier: v.supplier || null,
        unit_price_cents: toCents(v.unit_price), expires_on: v.expires_on || null, storage: v.storage || null, notes: v.notes || null,
        ...(box && { barcode: box.code, pack: Number(v.pack) }),
      });
      onAdded();
      if (!another) return onClose();
      const film = stocks.data?.find((s) => s.id === Number(v.stock_id));
      setAdded(`Added ${plural(rolls)}${film ? ` of ${film.manufacturer} ${film.name}` : ''}.`);
      // The next box is usually from the same order, but has its own price and expiry.
      setV((old) => ({ ...old, stock_id: '', unit_price: '', expires_on: '', notes: '' }));
      setBox(null); setScanning(true);
    } catch (err) { setError(err); }
    setBusy(false);
    return undefined;
  };
  if (scanning) {
    return (
      <Modal title="Scan a film box" onClose={onClose}>
        <div className="stack">
          {added && <p style={{ margin: 0 }} role="status">{added} Scan the next box, or close this when you're done.</p>}
          <BarcodeScanner onFound={found} />
          <div><button type="button" className="linkish" onClick={() => setScanning(false)}>Enter the details without a barcode</button></div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Add purchase" onClose={onClose}>
      <Loading state={stocks}>
        {(list) => (
          <form onSubmit={submit} className="stack">
            {box ? (
              <p style={{ margin: 0 }} role="status">{box.known ? 'Glassine knows this box. Check the details and add it.'
                : 'This box is new to Glassine. Choose its film once, and the next scan fills it in.'} <span className="muted small">Barcode {box.code}</span></p>
            ) : <div><button type="button" onClick={() => setScanning(true)}>Scan the box instead</button></div>}
            <Fields value={v} onChange={onChange} fields={[
              { k: 'stock_id', label: 'Film stock', required: true, wide: true, gear: { kind: 'stocks', list } },
              { k: 'format', label: 'Format', required: true, options: FORMATS.map((f) => [f, FORMAT_LABEL[f]]) },
              { k: 'exposures', label: 'Exposures', type: 'number' },
              ...(box ? [
                { k: 'pack', label: 'Rolls in each box', type: 'number', required: true },
                { k: 'qty', label: 'Boxes', type: 'number', required: true },
              ] : [{ k: 'qty', label: 'Quantity', type: 'number', required: true }]),
              { k: 'unit_price', label: 'Price per roll', type: 'number', step: '0.01' },
              { k: 'purchased_on', label: 'Bought on', type: 'date' },
              { k: 'expires_on', label: 'Expires', type: 'date' },
              { k: 'supplier', label: 'Supplier' },
              { k: 'storage', label: 'Storage', options: ['fridge', 'freezer', 'shelf'] },
              { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
            ]} />
            <ErrorBox error={error} />
            <div className="row">
              <button className="primary big" type="submit" disabled={busy}>Add {plural(rolls)}</button>
              {box && <button className="big" type="submit" value="another" disabled={busy}>Add and scan another</button>}
            </div>
          </form>
        )}
      </Loading>
    </Modal>
  );
}
