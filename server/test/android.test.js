import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FILE, text } from '../../scripts/android-films.js';
import * as map from '../../scripts/android-map.js';

test('the Android app has the same film list', () => {
  assert.equal(fs.readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n'), text, 'Run node scripts/android-films.js');
});

test('the Android app draws the map as the desktop app does', () => {
  for (const theme of ['light', 'dark']) assert.equal(fs.readFileSync(map.file(theme), 'utf8').replaceAll('\r\n', '\n'), map.text(theme), 'Run node scripts/android-map.js');
});
