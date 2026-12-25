import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FILE, text } from '../../scripts/android-films.js';

test('the Android app has the same film list', () => {
  assert.equal(fs.readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n'), text, 'Run node scripts/android-films.js');
});
