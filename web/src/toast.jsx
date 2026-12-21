import { useEffect, useState } from 'react';
import Icon from './icons.jsx';

// One message at a time, saying what just happened, with Undo where it can be taken back.
let show = () => {};
export const notify = (text, undo) => show({ text, undo, id: Date.now() });
export const clearToast = () => show(null);

export function Toasts() {
  const [t, setT] = useState(null);
  useEffect(() => { show = setT; return () => { show = () => {}; }; }, []);
  useEffect(() => {
    if (!t) return undefined;
    const timer = setTimeout(() => setT(null), t.undo ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [t]);
  return (
    <div role="status">
      {t && (
        <div className="toast">
          <Icon name="check" size={18} /><span>{t.text}</span>
          {t.undo ? <button onClick={() => { setT(null); t.undo(); }}>Undo</button> : <span />}
        </div>
      )}
    </div>
  );
}
