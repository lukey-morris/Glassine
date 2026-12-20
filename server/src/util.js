export class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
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
