import { badRequest } from '../util.js';

/**
 * Digits of a retail barcode (EAN-8, UPC-A or EAN-13), or null if they don't add up.
 * UPC-A is EAN-13 with a leading zero, and readers report it either way, so it's stored as EAN-13.
 */
export function normaliseBarcode(text) {
  const d = String(text ?? '').replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(d)) return null;
  const sum = [...d].reverse().reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  if (sum % 10) return null;
  return d.length === 12 ? `0${d}` : d;
}

/** Remember what a box holds, so the next scan of the same barcode fills it in. */
export function rememberBarcode(db, code, { stock_id, format, exposures, pack }) {
  db.prepare(`INSERT INTO film_barcode (code, stock_id, format, exposures, pack) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (code) DO UPDATE SET stock_id = excluded.stock_id, format = excluded.format,
      exposures = excluded.exposures, pack = excluded.pack`).run(code, stock_id, format, exposures ?? null, pack);
}

export default async function barcodeRoutes(app, { db }) {
  /** What this barcode was last saved as; film is null the first time a box is scanned. */
  app.get('/api/barcodes/:code', async (req) => {
    const code = normaliseBarcode(req.params.code);
    if (!code) throw badRequest('That isn\'t a complete barcode. Check the digits and try again.');
    return { code, film: db.prepare('SELECT stock_id, format, exposures, pack FROM film_barcode WHERE code = ?').get(code) || null };
  });
}
