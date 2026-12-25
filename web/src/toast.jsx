import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import { clamp, usePresence } from './motion.js';

// One message at a time, saying what just happened, with Undo where it can be taken back.
let show = () => {};
export const notify = (text, undo) => show({ text, undo, id: Date.now() });
export const clearToast = () => show(null);

const rise = (el, x) => { el.style.opacity = clamp(x * 1.5, 0, 1); el.style.transform = `translate(-50%, ${(1 - x) * 40}px)`; };

export function Toasts() {
  const [t, setT] = useState(null);
  useEffect(() => { show = setT; return () => { show = () => {}; }; }, []);
  useEffect(() => {
    if (!t) return undefined;
    const timer = setTimeout(() => setT(null), t.undo ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [t]);
  const [shown, ref] = usePresence(t, rise);
  return (
    <div role="status">
      {shown && (
        <div className="toast" ref={ref}>
          <Icon name="check" size={18} /><span>{shown.text}</span>
          {shown.undo ? <button onClick={() => { setT(null); shown.undo(); }}>Undo</button> : <span />}
        </div>
      )}
    </div>
  );
}
