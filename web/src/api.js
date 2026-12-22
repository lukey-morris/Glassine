import { cacheGet, cacheSet, queueAll, queueAdd, queueDelete } from './idb.js';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const listeners = new Set();
export const onQueueChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = async () => { const q = await queueAll(); listeners.forEach((fn) => fn(q)); };

async function raw(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error || res.statusText);
  return data;
}

/** GET, falling back to the last cached copy when the network is down. */
export async function get(url, { cache = true } = {}) {
  try {
    const data = await raw('GET', url);
    if (cache) cacheSet(url, data).catch(() => {});
    return data;
  } catch (e) {
    if (e instanceof ApiError || !cache) throw e;
    const cached = await cacheGet(url);
    if (cached !== undefined) return cached;
    throw new ApiError(0, 'Offline and nothing cached yet');
  }
}

export const post = (url, body = {}) => {
  window.dispatchEvent(new Event('activity')); // for the status bar
  return raw('POST', url, body);
};
export const patch = (url, body) => raw('PATCH', url, body);
export const put = (url, body = {}) => raw('PUT', url, body);
export const del = (url) => raw('DELETE', url);

/** Queue a write for background sync (offline-first). Resolves once queued, not once sent. */
export async function enqueue(method, url, body, { wait = false } = {}) {
  await queueAdd({ method, url, body, at: Date.now() });
  await emit();
  const s = sync().catch(() => 0);
  if (wait) await s;
}

let syncing = null;
/** Replay queued writes in order. Stops at the first network failure; drops writes the server rejects. */
export function sync() {
  syncing ??= (async () => {
    let sent = 0;
    try {
      // Keep going until the queue is empty: more writes can arrive while these are being sent.
      for (let items; (items = await queueAll()).length;) {
        const item = items[0];
        try {
          await raw(item.method, item.url, item.body);
        } catch (e) {
          if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 408 || e.status === 429) break;
          console.warn('Dropping rejected queued write', item, e.message);
        }
        await queueDelete(item.seq);
        sent++;
      }
    } finally {
      syncing = null;
      await emit();
    }
    return sent;
  })();
  return syncing;
}

export const pendingQueue = queueAll;

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => sync());
  setInterval(() => { if (navigator.onLine) sync(); }, 30000);
}

/** Random id that works without a secure context (crypto.randomUUID needs HTTPS). */
export function clientId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
