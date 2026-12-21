import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { normaliseBarcode } from '../src/routes/barcodes.js';

let ctx, stocks;
before(async () => { ctx = await makeApp(); stocks = (await ctx.call('GET', '/api/stocks')).body; });
after(async () => { await ctx.app.close(); });
const look = async (code) => (await ctx.call('GET', `/api/barcodes/${code}`));
const buy = (o) => ctx.call('POST', '/api/rolls/purchase', { stock_id: stocks[0].id, format: '35mm', exposures: 36, ...o });

test('UPC-A and EAN-13 are the same barcode, and bad digits are refused', () => {
  assert.equal(normaliseBarcode('036000291452'), '0036000291452');
  assert.equal(normaliseBarcode('0036000291452'), '0036000291452');
  assert.equal(normaliseBarcode('4006381 333931'), '4006381333931');
  assert.equal(normaliseBarcode('73513537'), '73513537');
  for (const bad of ['4006381333932', '12345', '', null, 'https://x.y']) assert.equal(normaliseBarcode(bad), null);
});

test('a box is learned when it is added to stock, and corrected by a later purchase', async () => {
  assert.deepEqual((await look('036000291452')).body, { code: '0036000291452', film: null });
  assert.equal((await look('036000291453')).status, 400);

  const r = await buy({ qty: 10, barcode: '036000291452', pack: 5 });
  assert.deepEqual([r.status, r.body.length], [201, 10]);
  assert.deepEqual((await look('0036000291452')).body.film, { stock_id: stocks[0].id, format: '35mm', exposures: 36, pack: 5 });

  await buy({ stock_id: stocks[1].id, format: '120', exposures: null, qty: 1, barcode: '0036000291452', pack: 1 });
  assert.deepEqual((await look('036000291452')).body.film, { stock_id: stocks[1].id, format: '120', exposures: null, pack: 1 });
});

test('a purchase that fails adds no rolls and learns nothing', async () => {
  const count = async () => (await ctx.call('GET', '/api/inventory')).body.totals.rolls;
  const n = await count();
  assert.equal((await buy({ qty: 1, barcode: '4006381333932' })).status, 400);
  assert.equal((await buy({ qty: 1, barcode: '4006381333931', pack: 0 })).status, 400);
  assert.equal(await count(), n);
  assert.equal((await look('4006381333931')).body.film, null);
});

test('deleting a film forgets its barcodes', async () => {
  const s = (await ctx.call('POST', '/api/stocks', { manufacturer: 'Test', name: 'Film', box_iso: 100, type: 'bw', process: 'BW' })).body;
  const [roll] = (await buy({ stock_id: s.id, qty: 1, barcode: '73513537' })).body;
  await ctx.call('DELETE', `/api/rolls/${roll.id}`);
  assert.equal((await ctx.call('DELETE', `/api/stocks/${s.id}`)).status, 204);
  assert.equal((await look('73513537')).body.film, null);
});
