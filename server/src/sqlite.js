// Thin wrapper over the built-in node:sqlite giving the small better-sqlite3-style
// API the app uses (prepare().all/get/run/pluck, transaction, pragma). Using the
// built-in driver means no native module to rebuild for Electron.
import { DatabaseSync } from 'node:sqlite';

// Extended result codes → names used by the routes.
const CODES = {
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  275: 'SQLITE_CONSTRAINT_CHECK',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  19: 'SQLITE_CONSTRAINT',
};

function wrapError(e) {
  if (e && typeof e.errcode === 'number') {
    e.code = CODES[e.errcode] || `SQLITE_${e.errcode}`;
  }
  return e;
}

const isNamed = (a) => a.length === 1 && a[0] !== null && typeof a[0] === 'object' && !Array.isArray(a[0]);

class Statement {
  constructor(stmt, sql) {
    this.stmt = stmt;
    this.names = new Set([...sql.matchAll(/[@:$]([A-Za-z_]\w*)/g)].map((m) => m[1]));
    this.plucked = false;
  }
  pluck() { this.plucked = true; return this; }
  args(a) {
    if (!isNamed(a)) return a;
    // node:sqlite rejects unknown named parameters; keep only the ones in the SQL.
    const o = {};
    for (const [k, v] of Object.entries(a[0])) if (this.names.has(k)) o[k] = v === undefined ? null : v;
    return [o];
  }
  first(row) { return row && this.plucked ? Object.values(row)[0] : row; }
  all(...a) {
    try { const rows = this.stmt.all(...this.args(a)); return this.plucked ? rows.map((r) => Object.values(r)[0]) : rows; }
    catch (e) { throw wrapError(e); }
  }
  get(...a) {
    try { return this.first(this.stmt.get(...this.args(a))); } catch (e) { throw wrapError(e); }
  }
  run(...a) {
    try {
      const r = this.stmt.run(...this.args(a));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    } catch (e) { throw wrapError(e); }
  }
}

export class Database {
  constructor(file) {
    this.file = file;
    this.db = new DatabaseSync(file);
    this.depth = 0;
  }
  /** Reconnect after the file was replaced (restore). Everyone holding this object sees the new data. */
  reopen() { this.db = new DatabaseSync(this.file); this.depth = 0; }
  prepare(sql) {
    try { return new Statement(this.db.prepare(sql), sql); } catch (e) { throw wrapError(e); }
  }
  exec(sql) { try { this.db.exec(sql); } catch (e) { throw wrapError(e); } }
  pragma(s) { this.exec(`PRAGMA ${s}`); }
  /** Returns a function that runs fn inside a transaction (nested calls use savepoints). */
  transaction(fn) {
    return (...args) => {
      const sp = `sp${this.depth}`;
      this.exec(this.depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
      this.depth++;
      try {
        const out = fn(...args);
        this.depth--;
        this.exec(this.depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return out;
      } catch (e) {
        this.depth--;
        this.exec(this.depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      }
    };
  }
  close() { try { this.db.close(); } catch { /* already closed */ } }
}
