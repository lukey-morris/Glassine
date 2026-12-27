// Glassine desktop shell (macOS, Windows, Linux): runs the API in-process on
// 127.0.0.1 and shows the UI. Everything platform-specific lives in this file.
import { app, BrowserWindow, dialog, ipcMain, shell, session, systemPreferences, Menu, Notification, nativeTheme } from 'electron';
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
  if (win && !win.webContents.isLoading()) win.webContents.send('glassine:open', route);
  else { pendingRoute = route; if (!win && baseUrl) createWindow(); }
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

let server;
let baseUrl;
let win;

async function startServer() {
  const { config } = await import('../server/src/config.js');
  const { buildApp } = await import('../server/src/app.js');
  config.dataDir = process.env.DATA_DIR || app.getPath('userData');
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
    show: false, // until the page is drawn: its theme can differ from the system's
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  win.loadURL(baseUrl + (pendingRoute ? `#${pendingRoute}` : ''));
  pendingRoute = null;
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
ipcMain.on('glassine:theme', (_e, pref) => {
  if (!['system', 'light', 'dark'].includes(pref)) return;
  nativeTheme.themeSource = pref;
  win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#161719' : '#fcfcfa');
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
  try {
    await startServer();
  } catch (e) {
    dialog.showErrorBox('Glassine could not start', String(e?.stack || e));
    app.quit();
    return;
  }
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  setupSession();
  createWindow();
  const { getPref } = await import('../server/src/routes/settings.js');
  setupUpdates({
    isAuto: () => !!getPref(server.db, 'auto_update'),
    beforeInstall: closeServer,
    send: (s) => win?.webContents.send('glassine:update', s),
  });
  setTimeout(notifyReminders, 5000);
  setInterval(notifyReminders, 6 * 60 * 60 * 1000);
  app.on('activate', () => { if (!win) createWindow(); });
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
