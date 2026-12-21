import { useEffect, useState } from 'react';
import { useRoute, match } from './router.js';
import { onQueueChange, pendingQueue, sync } from './api.js';
import Cameras from './pages/Cameras.jsx';
import Inventory from './pages/Inventory.jsx';
import Rolls from './pages/Rolls.jsx';
import Roll from './pages/Roll.jsx';
import Logger from './pages/Logger.jsx';
import Gear from './pages/Gear.jsx';
import Library from './pages/Library.jsx';
import Search from './pages/Search.jsx';
import Settings from './pages/Settings.jsx';
import { get } from './api.js';
import { themePref, resolvedTheme, setThemePref, onThemeChange } from './theme.js';

const NAV = [
  ['/', 'Cameras'],
  ['/inventory', 'Inventory'],
  ['/rolls', 'Rolls'],
  ['/library', 'Library'],
  ['/search', 'Search'],
  ['/gear', 'Gear'],
  ['/settings', 'Settings'],
];

const desktop = !!window.glassine?.desktop;

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    const off = onQueueChange((q) => setPending(q.length));
    pendingQueue().then((q) => setPending(q.length));
    sync();
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); off(); };
  }, []);
  return { online, pending };
}

function ThemeToggle() {
  const [pref, setPref] = useState(themePref);
  useEffect(() => onThemeChange(setPref), []);
  const dark = resolvedTheme(pref) === 'dark';
  return (
    <button className="theme-toggle" onClick={() => setThemePref(dark ? 'light' : 'dark')}
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
      {dark ? '☀︎' : '☾'}
    </button>
  );
}

export default function App() {
  const { path, query } = useRoute();
  const { online, pending } = useOnline();
  const [setup, setSetup] = useState(null); // null = checking, true = needs a photos folder
  const checkSetup = () => get('/api/settings', { cache: false }).then((s) => setSetup(!s.photos_dir), () => setSetup(false));
  useEffect(() => { checkSetup(); }, []);
  let page, p;
  if (setup) page = <Settings firstRun onSaved={() => { setSetup(false); location.hash = '/'; }} />;
  else if (path === '/') page = <Cameras />;
  else if (path === '/inventory') page = <Inventory />;
  else if (path === '/rolls') page = <Rolls query={query} />;
  else if ((p = match('/rolls/:id', path))) page = <Roll id={p.id} tab={query.tab} />;
  else if ((p = match('/log/:id', path))) page = <Logger id={p.id} />;
  else if (path === '/gear') page = <Gear tab={query.tab} />;
  else if (path === '/library') page = <Library query={query} />;
  else if (path === '/search') page = <Search q={query.q} />;
  else if (path === '/settings') page = <Settings />;
  else page = <p>Not found. <a href="#/">Home</a></p>;

  const section = '/' + (path.split('/')[1] || '');
  const active = section === '/log' ? '/' : section;
  return (
    <>
      <header className="topbar">
        <nav>
          <span className="brand">Glassine</span>
          {NAV.map(([to, label]) => (
            <a key={to} href={'#' + to} className={active === to ? 'active' : ''}>{label}</a>
          ))}
          <ThemeToggle />
        </nav>
      </header>
      {((!online && !desktop) || pending > 0) && (
        <div className="offline">
          {!online && !desktop ? 'Offline. ' : ''}{pending > 0 ? `${pending} change${pending > 1 ? 's' : ''} waiting to sync` : 'Showing saved data'}
        </div>
      )}
      <main className={path === '/library' && !setup ? 'wide' : ''}>{page}</main>
    </>
  );
}
