import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The movement maths has no page behind it, so React (installed for the web app only) is left out.
register('data:text/javascript,' + encodeURIComponent(`
  export const resolve = (s, c, next) => (s === 'react' ? { url: 'stub:react', shortCircuit: true } : next(s, c));
  export const load = (u, c, next) => (u === 'stub:react' ? { format: 'module', shortCircuit: true, source: 'export const useLayoutEffect = 0, useRef = 0, useState = 0;' } : next(u, c));
`));
const { Spring, landing, rubber } = await import('../../web/src/motion.js');

const run = (s, seconds, each) => { for (let t = 0; t < seconds; t += 1 / 60) { s.step(1 / 60); each?.(s.x); } };

test('a spring arrives without going past, and can turn round partway without a jump', () => {
  const s = new Spring(0, { ms: 300 });
  s.to = 1;
  let most = 0;
  run(s, 0.08, (x) => { most = Math.max(most, x); });
  assert.ok(s.x > 0.1 && s.x < 0.95, `partway at ${s.x}`);
  const at = s.x;
  s.to = 0;
  s.step(1 / 60);
  assert.ok(Math.abs(s.x - at) < 0.25, 'carries on from where it was');
  run(s, 1, (x) => { most = Math.max(most, x); assert.ok(x > -0.001); });
  assert.ok(most <= 1);
  assert.deepEqual([s.x, s.v], [0, 0]);
});

test('letting go of a frame: flicks, slow drags and the ends', () => {
  const at = (o) => landing({ stride: 1000, base: 3, index: 3, going: 0, count: 12, x: 3000, v: 0, ...o });
  assert.equal(at({ x: 3100, v: 1500 }), 4, 'a quick flick goes one on');
  assert.equal(at({ x: 3100, v: 9000 }), 4, 'and only one');
  assert.equal(at({ x: 3150 }), 3, 'a short slow drag goes back');
  assert.equal(at({ x: 3600 }), 4, 'a long slow drag goes to the nearest');
  assert.equal(at({ x: 3300, v: 1500, index: 4, going: 1 }), 5, 'flicking again on the way adds one');
  assert.equal(at({ x: 3300, v: -1500, index: 4, going: 1 }), 3, 'flicking back returns');
  assert.equal(at({ x: 0, v: -3000, base: 0, index: 0 }), 0);
  assert.equal(at({ x: 11000, v: 3000, base: 11, index: 11 }), 11);
});

test('past the ends a drag gives less and less', () => {
  assert.equal(rubber(500, 1000, 800), 500);
  assert.ok(rubber(-200, 1000, 800) > -200 && rubber(-200, 1000, 800) < 0);
  assert.ok(rubber(1200, 1000, 800) < 1200 && rubber(1200, 1000, 800) > 1000);
});
