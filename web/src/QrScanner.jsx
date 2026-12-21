import { useEffect, useRef, useState } from 'react';
import { Modal, ErrorBox } from './ui.jsx';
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
      {open && <Scanner onClose={() => setOpen(false)} />}
    </>
  );
}

function Scanner({ onClose }) {
  const video = useRef();
  const [error, setError] = useState(null);
  const [other, setOther] = useState(false);
  useEffect(() => {
    let stream, timer, live = true;
    (async () => {
      try {
        const { default: jsQR } = await import('jsqr');
        if (window.glassine?.askCamera && !(await window.glassine.askCamera())) throw Object.assign(new Error(), { name: 'NotAllowedError' });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
        if (!live) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const look = () => {
          const v = video.current;
          if (!live || !v) return;
          if (v.videoWidth) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0);
            const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
            const code = hit && codeFromLabel(hit.data);
            if (code) { onClose(); go(`/open/${encodeURIComponent(code)}`); return; }
            setOther(!!hit?.data);
          }
          timer = setTimeout(look, 150);
        };
        look();
      } catch (e) {
        if (live) setError(new Error(e.name === 'NotAllowedError' ? 'Glassine isn\'t allowed to use the camera. On a Mac, turn it on in System Settings → Privacy & Security → Camera.'
          : e.name === 'NotFoundError' ? 'No camera found on this computer.' : `The camera didn't start: ${e.message}`));
      }
    })();
    return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title="Scan a sleeve label" onClose={onClose}>
      <div className="stack">
        <ErrorBox error={error} />
        {!error && <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 8, background: '#000', aspectRatio: '16 / 9' }} />}
        <p className="muted small" style={{ margin: 0 }}>{other ? 'That QR code isn\'t a Glassine label.' : 'Hold the QR code on the sleeve up to the camera. Nothing is recorded.'}</p>
      </div>
    </Modal>
  );
}
