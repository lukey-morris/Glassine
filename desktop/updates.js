// In-app updates from GitHub Releases (electron-updater). Only published, non-draft releases count.
import { app, ipcMain } from 'electron';
import updater from 'electron-updater';

const EVERY = 6 * 60 * 60 * 1000;

/** Plain-language reason for an update problem; the full error goes to the log. */
function explain(e) {
  const m = String(e?.message || e);
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|ETIMEDOUT|ECONNRE|ERR_NETWORK|ERR_CONNECTION/i.test(m)) return 'Couldn\'t reach GitHub. Check your connection and try again.';
  if (/latest.*\.yml|No published versions|404/i.test(m)) return 'No update information found on GitHub yet.';
  if (/code signature|signed/i.test(m)) return 'This copy of Glassine isn\'t signed, so it can\'t update itself. Download the new version from GitHub once.';
  return `The update didn't work: ${m.split('\n')[0].slice(0, 200)}`;
}

/**
 * `isAuto()` reads the setting; `beforeInstall()` must finish before the app is replaced (it closes
 * the server and database). `send(state)` tells the window.
 */
export function setupUpdates({ isAuto, beforeInstall, send }) {
  const { autoUpdater } = updater;
  let state = { state: app.isPackaged ? 'idle' : 'off', current: app.getVersion() };
  const set = (s) => { state = { current: app.getVersion(), version: state.version, ...s }; send(state); };
  ipcMain.handle('glassine:update-get', () => state);
  if (!app.isPackaged) {
    for (const c of ['check', 'download', 'install']) ipcMain.handle(`glassine:update-${c}`, () => {});
    return;
  }

  autoUpdater.logger = console;
  autoUpdater.autoInstallOnAppQuit = true;
  let quiet = false; // background checks don't show errors: being offline isn't worth a message
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => set({ state: 'none' }));
  autoUpdater.on('update-available', (i) => set({ state: autoUpdater.autoDownload ? 'downloading' : 'available', version: i.version }));
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: p.percent }));
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => set(quiet ? { state: 'idle' } : { state: 'error', error: explain(e) }));

  const check = async (background) => {
    if (['checking', 'downloading', 'ready'].includes(state.state)) return;
    quiet = background;
    autoUpdater.autoDownload = isAuto();
    await autoUpdater.checkForUpdates().catch(() => {}); // reported by the 'error' event
  };
  ipcMain.handle('glassine:update-check', () => check(false));
  ipcMain.handle('glassine:update-download', async () => { quiet = false; await autoUpdater.downloadUpdate().catch(() => {}); });
  ipcMain.handle('glassine:update-install', async () => {
    if (state.state !== 'ready') return;
    await beforeInstall();
    autoUpdater.quitAndInstall(false, true);
  });
  const auto = () => { if (isAuto()) check(true); };
  setTimeout(auto, 10000);
  setInterval(auto, EVERY);
}
