// Writes the desktop app's film list into the Android app, for using it without a computer.
//   node scripts/android-films.js   after changing server/src/seed.js. A test in server/test/android.test.js fails until you do.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as seed from '../server/src/seed.js';

export const FILE = new URL('../android/core/src/main/resources/films.txt', import.meta.url);
const title = (f) => `${f[0]} ${f[1]}`;
const names = new Set();
const lines = Object.values(seed).filter(Array.isArray).flat()
  .filter((f) => { const n = title(f).toLowerCase(); return !names.has(n) && names.add(n); })
  .sort((a, b) => title(a).localeCompare(title(b), 'en', { sensitivity: 'base', numeric: true })).map((f) => f.join('|'));
/** Maker, name, box ISO, type and process, one film a line. */
export const text = `${lines.join('\n')}\n`;
if (process.argv[1] === fileURLToPath(import.meta.url)) { fs.writeFileSync(FILE, text); console.log(`${lines.length} films`); }
