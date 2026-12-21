import { useEffect } from 'react';
import { get } from '../api.js';
import { useLoad } from '../ui.jsx';

/** Target of a sleeve label's link: find the roll by its code and show it. */
export default function OpenCode({ code }) {
  const rolls = useLoad(() => get('/api/rolls?code=' + encodeURIComponent(code), { cache: false }), [code]);
  const id = rolls.data?.[0]?.id;
  useEffect(() => { if (id) location.replace(`#/rolls/${id}`); }, [id]);
  if (rolls.loading || id) return <p className="muted">Opening {code}…</p>;
  return <p>There's no roll <span className="mono">{code}</span> in this library. <a href={`#/search?q=${encodeURIComponent(code)}`}>Search for it</a></p>;
}
