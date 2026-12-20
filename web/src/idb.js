// Minimal IndexedDB helper: a key/value "cache" store and an ordered "queue" store.
const DB_NAME = 'negsleeve';
let dbp;

function open() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('cache');
      db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const cacheGet = (key) => tx('cache', 'readonly', (s) => s.get(key));
export const cacheSet = (key, value) => tx('cache', 'readwrite', (s) => s.put(value, key));
export const queueAll = () => tx('queue', 'readonly', (s) => s.getAll());
export const queueAdd = (item) => tx('queue', 'readwrite', (s) => s.add(item));
export const queueDelete = (seq) => tx('queue', 'readwrite', (s) => s.delete(seq));
