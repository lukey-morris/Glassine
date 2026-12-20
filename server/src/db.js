import { Database } from './sqlite.js';
import fs from 'node:fs';
import path from 'node:path';
import { migrations } from './migrations.js';
import { STOCK_SEED } from './seed.js';

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP)');
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').pluck().all());
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      if (m.version === 1) seedStocks(db);
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(m.version);
    })();
  }
}

function seedStocks(db) {
  const ins = db.prepare(
    'INSERT INTO film_stock (manufacturer, name, box_iso, type, process) VALUES (?, ?, ?, ?, ?)'
  );
  for (const s of STOCK_SEED) ins.run(s[0], s[1], s[2], s[3], s[4]);
}
