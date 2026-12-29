// Glassine desktop shell (macOS, Windows, Linux): runs the API in-process on
// 127.0.0.1 and shows the UI. Everything platform-specific lives in this file.
import { app, BrowserWindow, WebContentsView, dialog, ipcMain, shell, session, systemPreferences, Menu, Notification, nativeTheme } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupUpdates } from './updates.js';
import { exportPage } from './export.js';

// Reading files, making previews and waiting for cloud downloads share these threads, and the usual 4 are soon all busy.
process.env.UV_THREADPOOL_SIZE ||= '20';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..'); // app root (inside app.asar when packaged)
const unpacked = (p) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

// Fixed port so the UI keeps the same origin (and its saved preferences) between launches.
const PREFERRED_PORT = Number(process.env.GLASSINE_PORT || 47311);

if (!app.requestSingleInstanceLock()) app.quit();

/* Sleeve labels link to glassine://roll/2026-014 */
if (app.isPackaged) app.setAsDefaultProtocolClient('glassine');
let pendingRoute = routeFrom(process.argv);

/** UI route for a glassine:// link among these arguments, or null. */
function routeFrom(args) {
  const m = args.map((a) => String(a).match(/^glassine:\/\/roll\/([^/?#\s]+)\/?$/)).find(Boolean);
  return m ? `/open/${m[1]}` : null;
}
function openRoute(route) {
  if (!route) return;
  if (baseUrl && win?.webContents.getURL().startsWith(baseUrl) && !win.webContents.isLoading()) win.webContents.send('glassine:open', route);
  else { pendingRoute = route; if (!win && baseUrl) openWindow(); }
}
app.on('open-url', (e, url) => { e.preventDefault(); openRoute(routeFrom([url])); });

function findExifTool() {
  const isWin = process.platform === 'win32';
  const dirs = [path.join(process.resourcesPath || '', 'exiftool'), path.join(root, 'vendor', 'exiftool')];
  if (isWin) {
    // Windows: the standalone exiftool.exe build (ships its own Perl in exiftool_files/).
    for (const d of dirs) if (fs.existsSync(path.join(d, 'exiftool.exe'))) return { bin: path.join(d, 'exiftool.exe'), args: [] };
    return { bin: 'exiftool.exe', args: [] };
  }
  // macOS / Linux: the Perl distribution, run with the system Perl.
  const perl = ['/usr/bin/perl', '/opt/homebrew/bin/perl', '/usr/local/bin/perl'].find((p) => fs.existsSync(p));
  for (const d of dirs) {
    if (perl && fs.existsSync(path.join(d, 'exiftool'))) return { bin: perl, args: [path.join(d, 'exiftool')] };
  }
  // An installed exiftool. Apps started from Finder get a minimal PATH, so check Homebrew too.
  for (const p of ['/opt/homebrew/bin/exiftool', '/usr/local/bin/exiftool', '/usr/bin/exiftool']) {
    if (fs.existsSync(p)) return { bin: p, args: [] };
  }
  return { bin: 'exiftool', args: [] };
}

const dataDir = () => process.env.DATA_DIR || app.getPath('userData');

let server;
let baseUrl;
let win;

async function startServer() {
  const { config } = await import('../server/src/config.js');
  const { buildApp } = await import('../server/src/app.js');
  config.dataDir = dataDir();
  config.webDir = path.join(root, 'web', 'dist');
  config.exiftoolConfig = unpacked(path.join(root, 'server', 'exiftool.config'));
  const et = findExifTool();
  config.exiftoolBin = et.bin;
  config.exiftoolArgs = et.args;
  server = await buildApp(config, { logger: !app.isPackaged && { level: 'warn' } });
  try {
    await server.listen({ port: PREFERRED_PORT, host: '127.0.0.1' });
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    await server.listen({ port: 0, host: '127.0.0.1' });
  }
  baseUrl = `http://127.0.0.1:${server.server.address().port}/`;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 500,
    title: 'Glassine',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161719' : '#fcfcfa',
    show: false, // until there's something drawn in it
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  // Links to other sites open in the default browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && !url.startsWith(baseUrl)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(baseUrl)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.on('closed', () => { win = null; });
}

/** Opens the app's page in the window. Resolves once it's drawn. */
async function loadApp() {
  const wc = win.webContents;
  const loaded = wc.loadURL(baseUrl + (pendingRoute ? `#${pendingRoute}` : ''));
  pendingRoute = null;
  await loaded;
  if (pendingRoute) { wc.send('glassine:open', pendingRoute); pendingRoute = null; } // a label link opened meanwhile
  // Then its first content, unless that takes a while.
  await wc.executeJavaScript(`new Promise((done) => {
    const end = Date.now() + 1500;
    const look = () => ((document.querySelector('main > *') && !document.querySelector('main .skeleton')) || Date.now() > end ? done() : setTimeout(look, 30));
    look();
  })`);
}

/** Opens a window that shows itself once the app is drawn, without the loading screen. */
function openWindow() {
  if (!win) createWindow();
  win.once('ready-to-show', () => win?.show());
  loadApp().catch(() => {});
}

/** Opens the window at once with the loading screen over it. Returns what to call when the app beneath is ready. */
async function openLoading() {
  createWindow();
  const own = win, view = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true } });
  const wc = view.webContents;
  let uncovered = 0;
  const fit = () => { const [width, height] = own.getContentSize(); view.setBounds({ x: 0, y: 0, width, height: height - uncovered }); };
  const remove = () => {
    if (own.isDestroyed() || !own.contentView.children.includes(view)) return;
    own.off('resize', fit);
    own.contentView.removeChildView(view);
    wc.close();
    own.webContents.focus();
  };
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#161719' : '#fcfcfa');
  fit();
  own.on('resize', fit);
  own.on('closed', () => { if (!wc.isDestroyed()) wc.close(); }); // a view isn't closed with its window
  // The app fades itself in as the view comes off, because on a Mac a view isn't see-through.
  const inApp = (js) => (own.isDestroyed() ? null : own.webContents.executeJavaScript(js).catch(() => {}));
  const finish = () => { remove(); inApp("document.getElementById('root')?.getAnimations().find((a) => a.id === 'opening')?.play()"); };
  wc.on('render-process-gone', finish);
  own.contentView.addChildView(view);
  await wc.loadFile(path.join(here, 'loading.html'), { query: { accent: look().accent } });
  if (own.isDestroyed()) return () => {};
  own.show();
  wc.focus();
  wc.executeJavaScript('play()').catch(() => {}).then(finish);
  // Opening the library can hold up this process, and with it what's drawn, so the screen gets there first.
  await Promise.race([wc.executeJavaScript('shown').catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
  return async () => {
    if (wc.isDestroyed()) return;
    // A page that's completely covered isn't drawn, and would be a black flash when uncovered. One line of it showing is enough.
    uncovered = 1;
    fit();
    await Promise.race([inApp(`new Promise((done) => {
      document.getElementById('root')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out', id: 'opening' }).pause();
      requestAnimationFrame(() => requestAnimationFrame(done));
    })`), new Promise((r) => setTimeout(r, 500))]);
    if (!wc.isDestroyed()) wc.executeJavaScript('ready()').catch(() => {});
  };
}

/* The theme and accent colour live in the page. A copy is kept for the loading screen, which comes before it. */
const THEMES = ['system', 'light', 'dark'], ACCENTS = ['yellow', 'green', 'red', 'purple'];
const lookFile = () => path.join(dataDir(), 'look.json');
function look() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(lookFile(), 'utf8')) || {}; } catch { /* none yet */ }
  return { theme: THEMES.includes(saved.theme) ? saved.theme : 'system', accent: ACCENTS.includes(saved.accent) ? saved.accent : 'yellow' };
}

ipcMain.handle('glassine:pick-folder', async (_e, current, title) => {
  const r = await dialog.showOpenDialog(win, {
    title: title || 'Choose your photos folder',
    message: title || 'Pick the folder that holds one subfolder per roll.',
    defaultPath: current || app.getPath('pictures'),
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});

// Import: a lab's folder or .zip, anywhere on this computer (usually Downloads).
ipcMain.handle('glassine:pick-import', async (_e, kind) => {
  const zip = kind === 'zip';
  const r = await dialog.showOpenDialog(win, {
    title: zip ? 'Choose the .zip from the lab' : 'Choose the folder of scans',
    defaultPath: app.getPath('downloads'),
    properties: zip ? ['openFile'] : ['openDirectory'],
    filters: zip ? [{ name: 'Zip archive', extensions: ['zip'] }] : undefined,
  });
  return r.canceled ? null : r.filePaths[0];
});

// Theme chosen in the UI ('system', 'light' or 'dark'): native title bar and menus follow it.
ipcMain.on('glassine:theme', (_e, pref, accent) => {
  if (!THEMES.includes(pref)) return;
  nativeTheme.themeSource = pref;
  win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#161719' : '#fcfcfa');
  const was = look();
  if (was.theme === pref && was.accent === accent) return;
  try { fs.writeFileSync(lookFile(), JSON.stringify({ theme: pref, accent })); } catch { /* only the loading screen's colours */ }
});

ipcMain.handle('glassine:reveal', async (_e, absPath) => {
  if (typeof absPath === 'string' && path.isAbsolute(absPath)) shell.showItemInFolder(absPath);
});

ipcMain.handle('glassine:export', (_e, opts) => exportPage(win, baseUrl, opts || {}));

// Scanning a sleeve label: macOS asks for camera access once per app.
ipcMain.handle('glassine:ask-camera', () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('camera') : true));

app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  openRoute(routeFrom(argv));
});

function setupSession() {
  // The UI only ever needs the camera (labels), location (shot logger) and the clipboard.
  const allowed = new Set(['media', 'geolocation', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(allowed.has(permission) && wc.getURL().startsWith(baseUrl)));
  // Say who's asking for map data, without a Referer.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://tiles.openfreemap.org/*'] }, (d, done) => {
    const headers = { ...d.requestHeaders, 'User-Agent': `Glassine/${app.getVersion()} (+https://github.com/lukey-morris/Glassine)` };
    delete headers.Referer;
    done({ requestHeaders: headers });
  });
}

/** One notification when there's a reminder that hasn't been shown before. */
async function notifyReminders() {
  try {
    const { reminders } = await import('../server/src/routes/insights.js');
    const { getPref, getSetting, putSetting } = await import('../server/src/routes/settings.js');
    if (!Notification.isSupported() || !getPref(server.db, 'notify')) return;
    const now = reminders(server.db);
    const seen = new Set(JSON.parse(getSetting(server.db, 'reminders_shown') || '[]'));
    const fresh = now.filter((r) => !seen.has(r.key));
    putSetting(server.db, 'reminders_shown', JSON.stringify(now.map((r) => r.key)));
    if (!fresh.length) return;
    const n = new Notification({ title: 'Glassine', body: fresh.slice(0, 3).map((r) => r.text).join('\n') + (fresh.length > 3 ? `\nand ${fresh.length - 3} more` : '') });
    n.on('click', () => { if (win) { win.show(); win.focus(); } openRoute('/inventory'); });
    n.show();
  } catch (e) { console.error('Reminder check failed', e); }
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = look().theme;
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  // Not when a sleeve label is opening a roll, or for a screen reader, which has nothing to say about it.
  const ready = pendingRoute || app.accessibilitySupportEnabled ? null : await openLoading().catch(() => null);
  try {
    await startServer();
  } catch (e) {
    dialog.showErrorBox('Glassine could not start', String(e?.stack || e));
    app.quit();
    return;
  }
  setupSession();
  if (!ready) openWindow();
  else if (win) loadApp().catch(() => {}).then(ready);
  const { getPref } = await import('../server/src/routes/settings.js');
  setupUpdates({
    isAuto: () => !!getPref(server.db, 'auto_update'),
    beforeInstall: closeServer,
    send: (s) => win?.webContents.send('glassine:update', s),
  });
  setTimeout(notifyReminders, 5000);
  setInterval(notifyReminders, 6 * 60 * 60 * 1000);
  app.on('activate', () => { if (!win) openWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// Close the database and ExifTool cleanly before quitting (or before an update replaces the app).
let closing = null, closed = false;
function closeServer() {
  closing ??= Promise.resolve(server?.close()).catch(() => {}).then(() => { closed = true; });
  return closing;
}
app.on('before-quit', (e) => {
  if (closed || !server) return;
  e.preventDefault();
  closeServer().then(() => app.quit());
});
