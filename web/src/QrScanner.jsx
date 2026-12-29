import { useState } from 'react';
import CameraView from './CameraView.jsx';
import { Modal } from './ui.jsx';
import { go } from './router.js';

/** Roll code from a sleeve label's QR code, or null if it's some other QR code. */
export const codeFromLabel = (text) => {
  const m = String(text).match(/^glassine:\/\/roll\/([^/?#]+)$/);
  try { return m && decodeURIComponent(m[1]); } catch { return null; }
};

/** Opens the webcam and jumps to the roll on the label held in front of it. */
export function ScanLabelButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Scan a label</button>
      {open && <LabelScanner onClose={() => setOpen(false)} />}
    </>
  );
}

export function LabelScanner({ onClose }) {
  const [other, setOther] = useState(false);
  const read = async (image) => {
    const { default: jsQR } = await import('jsqr');
    const hit = jsQR(image.data, image.width, image.height);
    const code = hit && codeFromLabel(hit.data);
    if (code) { onClose(); go(`/open/${encodeURIComponent(code)}`); return true; }
    setOther(!!hit?.data);
    return false;
  };
  return (
    <Modal title="Scan a sleeve label" onClose={onClose}>
      <CameraView read={read}
        hint={other ? 'That QR code isn\'t a Glassine label.' : 'Hold the QR code on the sleeve up to the camera. Nothing is recorded.'} />
    </Modal>
  );
}
