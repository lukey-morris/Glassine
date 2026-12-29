import { useEffect } from 'react';
import { get } from '../api.js';
import { folderLink } from '../router.js';
import { Skeleton } from '../ui.jsx';

/** The Library was a page of its own before 1.6. A link to one of its folders leads to that folder's roll. */
export default function OldLibraryLink({ path }) {
  useEffect(() => {
    const to = (hash) => { if (location.hash.startsWith('#/library')) location.replace(hash); };
    if (path == null) { to('#/rolls'); return; }
    get('/api/library', { cache: false }).then((lib) => { const r = lib.rolls[path]; to(r ? `#/rolls/${r.id}` : folderLink(path)); }, () => to('#/rolls'));
  }, [path]);
  return <Skeleton />;
}
