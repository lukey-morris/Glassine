// Writes the desktop app's film list into the iPhone app, for using it without a computer.
//   node scripts/ios-films.js   after changing server/src/seed.js. A test in server/test/phone.test.js fails until you do.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as seed from '../server/src/seed.js';

export const FILE = new URL('../ios/Core/Sources/GlassineCore/FilmList.swift', import.meta.url);
const films = Object.values(seed).filter(Array.isArray).flat();
const names = new Set();
const lines = films.filter((f) => { const n = `${f[0]} ${f[1]}`.toLowerCase(); return !names.has(n) && names.add(n); })
  .sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`, 'en', { sensitivity: 'base', numeric: true })).map((f) => f.join('|'));
export const text = `// Made by scripts/ios-films.js from server/src/seed.js. Don't edit it here.

enum FilmList {
    /// Maker, name, box ISO, type and process.
    static let text = #"""
${lines.map((l) => `        ${l}`).join('\n')}
        """#
}
`;
if (process.argv[1] === fileURLToPath(import.meta.url)) { fs.writeFileSync(FILE, text); console.log(`${lines.length} films`); }
