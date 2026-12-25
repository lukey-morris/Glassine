// Runs the shrunk Android app on an emulator or phone, then at a tablet's size, paired with a real desktop server: catches what tests on a computer can't.
//   node scripts/android-check.js <app.apk> <dir for pictures>
// It removes the test app at the end, with everything in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';

const [apk, out] = process.argv.slice(2);
const app = 'com.lukeymorris.glassine.test';
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unescape = (s) => s.replace(/&(quot|apos|lt|gt|amp|#(\d+));/g, (_, n, c) => c ? String.fromCodePoint(c) : { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' }[n]);

/** Everything on screen: its words and the middle of its box. */
function screen() {
  let xml;
  try {
    adb('shell', 'uiautomator', 'dump', '/sdcard/screen.xml');
    xml = adb('exec-out', 'cat', '/sdcard/screen.xml').toString();
  } catch { return []; } // nothing to read while the screen moves
  return [...xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
    .map(([, text, label, ...b]) => ({ words: unescape(text || label), at: [(+b[0] + +b[2]) / 2, (+b[1] + +b[3]) / 2] }));
}
async function see(words) {
  let all;
  for (let i = 0; i < 20; i++) {
    all = screen();
    const found = all.find((n) => n.words === words);
    if (found) return found;
    // Slow emulators get "isn't responding" about other apps, over ours.
    const wait = all.find((n) => n.words === 'Wait');
    if (wait) adb('shell', 'input', 'tap', ...wait.at.map(String));
    await sleep(1000);
  }
  picture('failed');
  throw new Error(`"${words}" isn't on screen. What is: ${all.map((n) => n.words).filter(Boolean).join(' | ')}`);
}
const tap = async (words) => adb('shell', 'input', 'tap', ...(await see(words)).at.map(String));
const picture = (name) => fs.writeFileSync(path.join(out, `${name}.png`), adb('exec-out', 'screencap', '-p'));

fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassine-'));
const desktop = spawn(process.execPath, ['scripts/ios-test-server.js', 'serve', dir], { stdio: 'inherit' });
try {
  adb('install', '-r', apk);
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA']) adb('shell', 'pm', 'grant', app, `android.permission.${p}`);
  adb('logcat', '-c');
  adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
  await see('Use on this phone');
  picture('1-welcome');
  await tap('Pair with my computer');
  await tap('Scan the code');
  await see('Scan the pairing code');
  await sleep(3000); // the camera starts
  picture('2-scan');

  const link = path.join(dir, 'pair-url');
  for (let i = 0; !fs.existsSync(link); i++) { assert.ok(i < 30, 'the desktop server started'); await sleep(1000); }
  adb('shell', `am start -a android.intent.action.VIEW -d '${fs.readFileSync(link, 'utf8')}' ${app}`);
  await see('Leica M4');
  await see('Synced');
  picture('3-paired');
  await tap('Load film in Leica M4');
  await tap('Ilford HP5 Plus');
  await tap('Load');
  await tap('Log shot 1');
  await tap('Log shot 2');
  await see('Log shot 3');
  picture('4-roll');

  let frames;
  for (let i = 0; i < 30 && frames?.length !== 2; i++) {
    await sleep(1000);
    const get = async (url) => (await fetch(`http://127.0.0.1:47399${url}`)).json();
    const [roll] = await get('/api/rolls?status=loaded');
    frames = roll && (await get(`/api/rolls/${roll.id}`)).frames;
  }
  assert.deepEqual(frames?.map((f) => f.number), [1, 2], 'both shots reached the computer');

  // The same roll on a tablet's screen, with its latest frame beside it.
  adb('shell', 'wm', 'size', '2560x1600');
  adb('shell', 'wm', 'density', '320');
  await see('Frame 2');
  await tap('Log shot 3');
  await see('Frame 3');
  picture('5-tablet');
  await tap('Stock');
  await see('Move or edit');
  picture('6-tablet-stock');
  console.log('Shots arrived:', frames.map((f) => [f.number, f.taken_at, f.lat, f.lng]));
} catch (e) {
  console.log(adb('logcat', '-d', '-s', 'AndroidRuntime:E').toString());
  throw e;
} finally {
  desktop.kill();
  for (const what of ['size', 'density']) adb('shell', 'wm', what, 'reset');
  try { adb('uninstall', app); } catch { /* it wasn't installed */ }
}
