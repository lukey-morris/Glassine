import { useEffect, useRef, useState } from 'react';
import { ErrorBox } from './ui.jsx';

/** Live webcam picture. Calls read(ImageData) a few times a second until it returns true. */
export default function CameraView({ read, hint }) {
  const video = useRef();
  const [error, setError] = useState(null);
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    let stream, timer, live = true;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    (async () => {
      try {
        if (window.glassine?.askCamera && !(await window.glassine.askCamera())) throw Object.assign(new Error(), { name: 'NotAllowedError' });
        if (!live) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
        if (!live) { stop(); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const look = async () => {
          const v = video.current;
          if (!live || !v) return;
          try {
            if (v.videoWidth) {
              canvas.width = v.videoWidth; canvas.height = v.videoHeight;
              ctx.drawImage(v, 0, 0);
              if (await latest.current(ctx.getImageData(0, 0, canvas.width, canvas.height))) return;
            }
          } catch (e) {
            if (live) { stop(); setError(new Error(`Reading the picture failed: ${e.message}`)); }
            return;
          }
          if (live) timer = setTimeout(look, 150);
        };
        look();
      } catch (e) {
        if (live) setError(new Error(e.name === 'NotAllowedError' ? 'Glassine isn\'t allowed to use the camera. On a Mac, turn it on in System Settings → Privacy & Security → Camera.'
          : e.name === 'NotFoundError' ? 'No camera found on this computer.' : `The camera didn't start: ${e.message}`));
      }
    })();
    return () => { live = false; clearTimeout(timer); stop(); };
  }, []);
  return (
    <div className="stack">
      <ErrorBox error={error} />
      {!error && <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 8, background: '#000', aspectRatio: '16 / 9' }} />}
      {!error && <p className="muted small" style={{ margin: 0 }}>{hint}</p>}
    </div>
  );
}
