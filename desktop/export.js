// Turns one of the UI's print pages into a PDF or image, in a hidden window.
import { app, BrowserWindow, dialog } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_SIDE = 16000; // Chromium can't capture more than 16384 px a side

async function waitReady(wc, ms = 120000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const r = await wc.executeJavaScript('window.__printError ? { error: window.__printError } : window.__printReady ? { ok: true } : null');
    if (r?.error) throw new Error(r.error);
    if (r) return;
    await new Promise((f) => setTimeout(f, 150));
  }
  throw new Error('The page took too long to load');
}

export async function renderPage(url, format) {
  // A hidden window never paints, so images need offscreen rendering.
  const w = new BrowserWindow({ show: false, width: 1240, height: 900, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: format !== 'pdf' } });
  try {
    await w.loadURL(url);
    await waitReady(w.webContents);
    if (format === 'pdf') return await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    const dbg = w.webContents.debugger;
    dbg.attach('1.3');
    const { width, height } = await w.webContents.executeJavaScript('(() => { const r = document.querySelector(".contact").getBoundingClientRect(); return { width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()');
    const { data } = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'jpeg', quality: 92, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: Math.min(2, MAX_SIDE / height) },
    });
    return Buffer.from(data, 'base64');
  } finally { w.destroy(); }
}

let lastDir;
/** Ask where to save, then render. Returns the saved path, or null if cancelled. */
export async function exportPage(win, baseUrl, { path: route, name, format }) {
  if (typeof route !== 'string' || !route.startsWith('/print/') || !['pdf', 'jpg'].includes(format)) throw new Error('Unknown export');
  const file = `${path.basename(String(name || 'Glassine'))}.${format}`;
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(lastDir || app.getPath('documents'), file),
    filters: [format === 'pdf' ? { name: 'PDF', extensions: ['pdf'] } : { name: 'JPEG image', extensions: ['jpg'] }],
  });
  if (r.canceled || !r.filePath) return null;
  lastDir = path.dirname(r.filePath);
  await fs.writeFile(r.filePath, await renderPage(`${baseUrl}#${route}`, format));
  return r.filePath;
}
