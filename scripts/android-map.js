// Writes the desktop app's map style into the Android app, without the coastlines for when there's no connection.
//   node scripts/android-map.js   after changing web/src/mapstyle.js. A test in server/test/android.test.js fails until you do.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mapStyle } from '../web/src/mapstyle.js';

export const file = (theme) => new URL(`../android/app/src/main/assets/map-${theme}.json`, import.meta.url);
export function text(theme) {
  const { sources: { map }, layers, ...style } = mapStyle(theme, true);
  return `${JSON.stringify({ ...style, sources: { map }, layers: layers.filter((l) => l.source !== 'land') })}\n`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const theme of ['light', 'dark']) fs.writeFileSync(file(theme), text(theme));
