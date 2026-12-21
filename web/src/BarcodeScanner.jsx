import { useState } from 'react';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import CameraView from './CameraView.jsx';
import { ErrorBox } from './ui.jsx';
import { get } from './api.js';

let reader;
/** The decoder, with its WebAssembly file served by Glassine (the library would fetch it from the internet). */
const loadReader = () => (reader ??= import('zxing-wasm/reader').then((m) => {
  m.prepareZXingModule({ overrides: { locateFile: (file, prefix) => (file.endsWith('.wasm') ? wasmUrl : prefix + file) } });
  return m;
}).catch((e) => { reader = null; throw e; }));

/** Reads the barcode on a film box with the webcam, a USB scanner or by typing. onFound({ code, film }) */
export default function BarcodeScanner({ onFound }) {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(null);
  const look = async (code) => onFound(await get(`/api/barcodes/${encodeURIComponent(code)}`, { cache: false }));
  const read = async (image) => {
    const { readBarcodes } = await loadReader();
    const [hit] = await readBarcodes(image, { formats: ['EAN13', 'EAN8', 'UPCA'], maxNumberOfSymbols: 1 });
    if (!hit?.text) return false;
    await look(hit.text);
    return true;
  };
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try { await look(typed.trim()); } catch (err) { setError(err); }
  };
  return (
    <div className="stack">
      <CameraView read={read} hint="Hold the barcode on the film box up to the camera. Nothing is recorded." />
      <form onSubmit={submit} className="row" style={{ alignItems: 'flex-end' }}>
        <label style={{ flex: 1 }}>Or type the number, or use a USB scanner
          <input autoFocus inputMode="numeric" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <button type="submit" disabled={!typed.trim()}>Look up</button>
      </form>
      <ErrorBox error={error} />
    </div>
  );
}
