import { lazy, Suspense, useEffect, useState } from 'react';
import { useRoute, match, go, startPage } from './router.js';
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
import Stats from './pages/Stats.jsx';
import Labels from './pages/Labels.jsx';
import PrintPage from './pages/Print.jsx';
import OpenCode from './pages/OpenCode.jsx';
import { Skeleton } from './ui.jsx';
import { UpdateBanner } from './updates.jsx';
import { get } from './api.js';
import Icon from './icons.jsx';
import { Toasts } from './toast.jsx';
import { loadFormats } from './formats.js';
import SyncButton from './SyncButton.jsx';
import StatusBar from './StatusBar.jsx';
import { themePref, resolvedTheme, setThemePref, onThemeChange } from './theme.js';

const MapPage = lazy(() => import('./pages/Map.jsx')); // the map library is only loaded when it's opened

const NAV = [
  ['/', 'Cameras', 'camera'],
  ['/inventory', 'Inventory', 'box'],
  ['/rolls', 'Rolls', 'film'],
  ['/library', 'Library', 'grid'],
  ['/map', 'Map', 'pin'],
  ['/stats', 'Stats', 'chart'],
];
const NAV_END = [
  ['/gear', 'Gear', 'lens'],
  ['/settings', 'Settings', 'gear'],
];
const mac = /Mac/.test(navigator.platform);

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
    loadFormats();
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); off(); };
  }, []);
  return { online, pending };
}

function ThemeToggle() {
  const [pref, setPref] = useState(themePref);
  useEffect(() => onThemeChange(setPref), []);
  const dark = resolvedTheme(pref) === 'dark';
  const label = dark ? 'Light mode' : 'Dark mode';
  return (
    <button className="side-btn side-end" onClick={() => setThemePref(dark ? 'light' : 'dark')} title={label} aria-label={label}>
      <Icon name={dark ? 'sun' : 'moon'} size={18} /><span>{label}</span>
    </button>
  );
}

function Sidebar({ active }) {
  useEffect(() => {
    const k = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); go('/search'); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const item = ([to, label, icon]) => (
    <a key={to} href={'#' + to} title={label} className={active === to ? 'active' : ''} aria-current={active === to ? 'page' : undefined}><Icon name={icon} size={18} /><span>{label}</span></a>
  );
  return (
    <nav className="side" aria-label="Main">
      <a className="brand" href={`#${startPage()}`} title="Go to your start page" onClick={(e) => { e.preventDefault(); go(startPage()); }}><img src="/icon.svg" alt="" /><span>Glassine</span></a>
      <a className={`side-search ${active === '/search' ? 'active' : ''}`} href="#/search" title="Search"><Icon name="search" size={18} /><span>Search</span><kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd></a>
      {NAV.map(item)}
      <hr />
      {NAV_END.map(item)}
      <SyncButton />
      <ThemeToggle />
    </nav>
  );
}

export default function App() {
  const route = useRoute();
  // Pages made for paper: no toolbar, always black on white.
  if (route.path.startsWith('/print/')) return <PrintPage path={route.path} query={route.query} />;
  return <Shell {...route} />;
}

function Shell({ path, query }) {
  const { online, pending } = useOnline();
  const [busy, setBusy] = useState(false); // the status bar is showing
  const [setup, setSetup] = useState(null); // null = checking, true = needs a photos folder
  const checkSetup = () => get('/api/settings', { cache: false }).then((s) => setSetup(!s.photos_dir), () => setSetup(false));
  useEffect(() => { checkSetup(); }, []);
  // A glassine:// link (from a sleeve label) opened while the app is running.
  useEffect(() => window.glassine?.onOpen?.((to) => { location.hash = to; }), []);
  let page, p;
  if (setup) page = <Settings firstRun onSaved={() => { setSetup(false); location.hash = '/'; }} />;
  else if (path === '/') page = <Cameras />;
  else if (path === '/inventory') page = <Inventory />;
  else if (path === '/rolls') page = <Rolls query={query} />;
  else if ((p = match('/rolls/:id', path))) page = <Roll key={p.id} id={p.id} tab={query.tab} />;
  else if ((p = match('/log/:id', path))) page = <Logger key={p.id} id={p.id} />;
  else if (path === '/gear') page = <Gear tab={query.tab} />;
  else if (path === '/library') page = <Library query={query} />;
  else if (path === '/map') page = <Suspense fallback={<Skeleton />}><MapPage /></Suspense>;
  else if (path === '/stats') page = <Stats query={query} />;
  else if (path === '/labels') page = <Labels query={query} />;
  else if ((p = match('/open/:code', path))) page = <OpenCode code={p.code} />;
  else if (path === '/search') page = <Search q={query.q} />;
  else if (path === '/settings') page = <Settings />;
  else page = <p>Not found. <a href="#/">Home</a></p>;

  const section = '/' + (path.split('/')[1] || '');
  const active = section === '/log' ? '/' : ['/labels', '/open'].includes(section) ? '/rolls' : section;
  return (
    <div className={`shell ${busy ? 'busy' : ''}`}>
      <Sidebar active={active} />
      <div className="shell-main">
        {((!online && !desktop) || pending > 0) && (
          <div className="offline">
            {!online && !desktop ? 'Offline. ' : ''}{pending > 0 ? `${pending} change${pending > 1 ? 's' : ''} saved here, waiting to sync` : 'Showing saved data'}
          </div>
        )}
        <UpdateBanner />
        <main className={['/map', '/library'].includes(path) && !setup ? 'wide' : ''}>{page}</main>
        <StatusBar onShown={setBusy} />
      </div>
      <Toasts />
    </div>
  );
}
