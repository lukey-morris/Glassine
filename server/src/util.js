export class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
/** Runs work(item) for every item, a few at a time. After a failure nothing new starts, and it rejects once what was running has ended. */
export async function eachOf(items, limit, work) {
  const next = [...items].entries();
  let failed = null;
  await Promise.all(Array.from({ length: limit }, async () => {
    for (const [i, item] of next) {
      try { await work(item, i); } catch (e) { failed ??= { e }; }
      if (failed) return;
    }
  }));
  if (failed) throw failed.e;
}
export const notFound = (what = 'Not found') => new HttpError(404, what);
export const badRequest = (msg) => new HttpError(400, msg);

/** Keep only whitelisted keys that are present in body. */
export function pick(body, keys) {
  const out = {};
  for (const k of keys) if (body && Object.prototype.hasOwnProperty.call(body, k)) out[k] = body[k] === '' ? null : body[k];
  return out;
}

export function updateRow(db, table, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @__id`;
  return db.prepare(sql).run({ ...fields, __id: id }).changes;
}

export function insertRow(db, table, fields) {
  const keys = Object.keys(fields);
  const sql = keys.length
    ? `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((k) => '@' + k).join(', ')})`
    : `INSERT INTO ${table} DEFAULT VALUES`;
  return db.prepare(sql).run(fields).lastInsertRowid;
}
