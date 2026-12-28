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
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
/** Whether the emulator or phone is still there. adb logcat would wait for it for ever. */
const there = () => { try { return adb('get-state').toString().trim() === 'device'; } catch { return false; } };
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
async function see(words) { // or a pattern
  let all;
  let gone = 0;
  for (let i = 0; i < 20; i++) {
    all = screen();
    gone = all.length || there() ? 0 : gone + 1;
    if (gone === 3) throw new Error(`The emulator or phone went away before "${words}" was on screen`);
    const found = all.find((n) => words instanceof RegExp ? words.test(n.words) : n.words === words);
    if (found) { console.log(`Saw "${found.words}"`); return found; }
    // Slow emulators get "isn't responding" about other apps, over ours.
    const wait = all.find((n) => n.words === 'Wait');
    if (wait) adb('shell', 'input', 'tap', ...wait.at.map(String));
    await sleep(1000);
  }
  picture('failed');
  throw new Error(`"${words}" isn't on screen. What is: ${all.map((n) => n.words).filter(Boolean).join(' | ')}`);
}
const tap = async (words) => adb('shell', 'input', 'tap', ...(await see(words)).at.map(String));
/** How many colours are in the middle of the screen. A map has many, and one that didn't load has a few. */
function colours() {
  const raw = adb('exec-out', 'screencap');
  const [w, h] = [raw.readUInt32LE(0), raw.readUInt32LE(4)];
  const start = raw.length - w * h * 4;
  const seen = new Set();
  for (let y = Math.round(h * 0.3); y < h * 0.65; y += 2) for (let x = 0; x < w; x += 2) seen.add(raw.readUIntLE(start + (y * w + x) * 4, 3));
  return seen.size;
}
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
  await see('Log shot 1');
  adb('emu', 'geo', 'fix', '144.9631', '-37.8136');
  await sleep(6000);
  await tap('Log shot 1');
  await tap('Log shot 2');
  await see('Log shot 3');
  picture('4-roll');

  let frames;
  for (let i = 0; i < 30 && !(frames?.length === 2 && frames.every((f) => f.lat)); i++) {
    await sleep(1000);
    const get = async (url) => (await fetch(`http://127.0.0.1:47399${url}`)).json();
    const [roll] = await get('/api/rolls?status=loaded');
    frames = roll && (await get(`/api/rolls/${roll.id}`)).frames;
  }
  assert.deepEqual(frames?.map((f) => f.number), [1, 2], 'both shots reached the computer');
  for (const f of frames) assert.ok(Math.abs(f.lat + 37.8136) < 0.001 && Math.abs(f.lng - 144.9631) < 0.001, `shot ${f.number} says where the phone was, not ${f.lat}, ${f.lng}`);

  // Move the first shot on the map. Only here does the map itself run.
  await tap('1');
  await see('Frame 1');
  for (let i = 0; i < 3; i++) { adb('shell', 'input', 'swipe', '500', '1500', '500', '500', '300'); await sleep(500); }
  await sleep(6000);
  picture('4a-frame');
  await tap(/^(Change|Add a) location$/);
  await see('Place frame 1');
  await tap('Where I am now');
  const from = (await see(/^[\d.]+° [NS], [\d.]+° [EW]$/)).words;
  let drawn = 0;
  for (let i = 0; i < 20 && drawn < 40; i++) { await sleep(2000); drawn = colours(); }
  picture('4a-map');
  console.log(`The map has ${drawn} colours`);
  assert.ok(drawn >= 40, 'the map is drawn');
  adb('shell', 'input', 'swipe', '500', '1000', '350', '1150', '800');
  await sleep(2500);
  const to = (await see(/^[\d.]+° [NS], [\d.]+° [EW]$/)).words;
  console.log(`Moved from ${from} to ${to}`);
  assert.notEqual(to, from, 'sliding the map moves the shot');
  picture('4a-moved');
  await tap('Set');
  await see(/Save to keep it/);
  await tap('Save');
  await see('Log shot 3');
  // The app and JavaScript round a last 5 differently, so 37.812945 can be 37.81295 here and 37.81294 there.
  const arrived = () => lat && Math.abs(Math.abs(lat) - parseFloat(to)) < 0.0000051;
  let lat;
  for (let i = 0; i < 30 && !arrived(); i++) {
    await sleep(1000);
    const get = async (url) => (await fetch(`http://127.0.0.1:47399${url}`)).json();
    lat = (await get(`/api/rolls/${(await get('/api/rolls?status=loaded'))[0].id}`)).frames[0].lat;
  }
  assert.ok(arrived(), `the computer has the new spot, not ${lat}`);

  // The light, from the emulator's own camera, which can't meter a spot.
  await tap('Light meter');
  await see(/^EV\s.*ISO\s400$/);
  await sleep(2000);
  picture('4b-meter');
  await tap('Back');
  await see('Log shot 3');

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

  // Every film to choose from, with the canister colours that come from a list inside the app.
  await see('Synced'); // until then its button is wider, and moves the one beside it
  await tap('Add film');
  await tap('Add without a barcode');
  await tap('Choose a film');
  await see('ADOX CHS 100 II');
  picture('6b-tablet-films');
  await tap('Back');
  await tap('Cancel');

  // Marks on a contact sheet, with a pen.
  await tap('Sheets');
  await tap('Kodak Portra 400');
  await see('Frame 1');
  await sleep(4000); // the pictures arrive
  const [x, y] = (await see('Frame 1')).at;
  adb('shell', 'input', 'stylus', 'swipe', ...[x - 80, y - 50, x + 90, y + 60, 400].map(String));
  await see('Frame 1, 1 mark');
  await tap('Yellow pencil');
  const [x2, y2] = (await see('Frame 2')).at;
  adb('shell', 'input', 'stylus', 'swipe', ...[x2 - 90, y2, x2 + 90, y2, 400].map(String));
  await see('Frame 2, 1 mark');
  picture('7-tablet-sheet');
  await tap('Frame 1, 1 mark');
  await tap('Pick');
  await sleep(3000); // the larger picture
  picture('8-tablet-frame');
  await tap('Back');
  await see('Frame 1, pick, 1 mark');
  await see('Synced');
  const marks = await (async () => {
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const get = async (url) => (await fetch(`http://127.0.0.1:47399${url}`)).json();
      const rolls = await Promise.all((await get('/api/rolls?status=scanned')).map((r) => get(`/api/rolls/${r.id}`)));
      const found = rolls.find((r) => r.scans.length).frames.filter((f) => f.marks);
      if (found.length === 2 && found[0].flag === 1) return found;
    }
    return [];
  })();
  assert.deepEqual(marks.map((f) => [f.number, JSON.parse(f.marks)[0].c]), [[1, 'red'], [2, 'yellow']], 'the marks reached the computer');

  // The loupe, slid over the film with a finger.
  await tap('Loupe');
  const [x3, y3] = (await see('Frame 3')).at;
  adb('shell', 'input', 'swipe', ...[x3, y3, x3 - 120, y3 + 160, 600].map(String));
  picture('8b-tablet-loupe');
  await tap('Share');
  await tap('Share as PDF');
  let menu = false;
  for (let i = 0; i < 20 && !menu; i++) { await sleep(1000); menu = /topResumedActivity.*(Chooser|Resolver)/i.test(adb('shell', 'dumpsys', 'activity', 'activities').toString()); }
  picture('9-tablet-share');
  assert.ok(menu, 'the share menu opened with the PDF');

  // A canister on the light table, dragged to the next stage.
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await tap('Lab');
  const [x4, y4] = (await see('Loaded')).at; // the canister is under this heading
  const [x5, y5] = (await see('Ready to develop')).at;
  adb('shell', 'input', 'swipe', ...[x4, y4 + 150, x5, y5 + 300, 900].map(String));
  await see('Finish this roll?');
  await tap('Finish');
  await see('Send to lab');
  picture('9b-tablet-lab');
  console.log('Shots arrived:', frames.map((f) => [f.number, f.taken_at, f.lat, f.lng]));
} catch (e) {
  if (there()) {
    console.log(adb('logcat', '-d', '-s', 'AndroidRuntime:E').toString());
    console.log(adb('shell', 'dumpsys', 'location').toString().split('\n').slice(0, 120).join('\n')); // what was asked for, and whether it was found
  }
  throw e;
} finally {
  desktop.kill();
  if (there()) {
    for (const what of ['size', 'density']) adb('shell', 'wm', what, 'reset');
    try { adb('uninstall', app); } catch { /* it wasn't installed */ }
  }
}
