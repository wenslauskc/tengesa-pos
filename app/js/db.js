// IndexedDB storage: all shop data lives on the device, so the till works with no internet.
const DB_NAME = 'tengesa';
const DB_VERSION = 3;
export const STORES = ['products', 'sales', 'customers', 'custTx', 'expenses', 'stockMoves', 'users', 'held', 'cashups', 'quotes', 'kv', 'outbox'];
// Shared between the shop's tills. 'held' (parked sales) and most of 'kv' stay on this device.
export const SYNCED = ['products', 'sales', 'customers', 'custTx', 'expenses', 'stockMoves', 'users', 'cashups', 'quotes', 'kv'];
const DEV_STAMPED = new Set(['sales', 'custTx', 'expenses', 'cashups', 'stockMoves']); // which till made it
const LOCAL_KV = ['license', 'device', 'shopId', 'clockMax', 'deviceKey', 'syncEpoch', 'syncCursor', 'syncInit', 'lastBackup', 'seq', 'lockReason', 'lockMessage', 'serverInfo', 'shopInfo', 'ratesUpdated', 'lastStockTake', 'qseq', 'fiscal'];
const isSynced = (store, obj) => (store === 'kv' ? obj && obj.k === 'settings' : SYNCED.includes(store));
let thisDevice = null;
export const setDevice = (d) => { thisDevice = d; };
const listeners = [];
export const onLocalChange = (fn) => listeners.push(fn);
const changed = (stores) => listeners.forEach((fn) => fn(stores));
function stamp(store, obj) {
  obj._u = Date.now();
  if (DEV_STAMPED.has(store) && !obj.dev && thisDevice) obj.dev = thisDevice;
}
const outboxRow = (store, id) => ({ id: store + '|' + id, s: store, rid: id, t: Date.now() + Math.random() });
const INDEXED = { sales: ['ts'], custTx: ['customerId', 'ts'], expenses: ['ts'], stockMoves: ['ts', 'productId'], cashups: ['ts'], quotes: ['ts'] };

let dbp;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const s of STORES) {
        if (d.objectStoreNames.contains(s)) continue;
        const os = d.createObjectStore(s, { keyPath: s === 'kv' ? 'k' : 'id' });
        if (s === 'outbox') continue;
        for (const ix of INDEXED[s] || []) os.createIndex(ix, ix);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export async function all(store) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).getAll());
}
export async function get(store, id) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).get(id));
}
// Normal writes: stamped and queued for sync. { local: true } = this device only (e.g. stock counts,
// which travel between tills as stock movements instead).
export async function put(store, obj, { local = false } = {}) {
  const d = await open();
  const sync = !local && isSynced(store, obj);
  if (sync) stamp(store, obj);
  const t = d.transaction(sync ? [store, 'outbox'] : [store], 'readwrite');
  t.objectStore(store).put(obj);
  if (sync) t.objectStore('outbox').put(outboxRow(store, store === 'kv' ? obj.k : obj.id));
  await done(t);
  if (sync) changed([store]);
}
export async function del(store, id) {
  const d = await open();
  const sync = store === 'kv' ? id === 'settings' : SYNCED.includes(store);
  const t = d.transaction(sync ? [store, 'outbox'] : [store], 'readwrite');
  t.objectStore(store).delete(id);
  if (sync) t.objectStore('outbox').put(outboxRow(store, id));
  await done(t);
  if (sync) changed([store]);
}
const done = (t) => new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); });
export async function range(store, index, from, to) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).index(index).getAll(IDBKeyRange.bound(from, to)));
}
export async function byIndex(store, index, value) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).index(index).getAll(value));
}
// Several writes that must all succeed together (e.g. a sale + stock changes + customer balance)
export async function tx(stores, fn) {
  const d = await open();
  let queued = false;
  return new Promise((resolve, reject) => {
    const t = d.transaction([...new Set([...stores, 'outbox'])], 'readwrite');
    const api = {
      put: (s, o, { local = false } = {}) => {
        const sync = !local && isSynced(s, o);
        if (sync) { stamp(s, o); t.objectStore('outbox').put(outboxRow(s, s === 'kv' ? o.k : o.id)); queued = true; }
        return t.objectStore(s).put(o);
      },
      del: (s, id) => {
        if (SYNCED.includes(s)) { t.objectStore('outbox').put(outboxRow(s, id)); queued = true; }
        return t.objectStore(s).delete(id);
      },
    };
    let result;
    try { result = fn(api); } catch (e) { t.abort(); reject(e); return; }
    t.oncomplete = () => { if (queued) changed(stores); resolve(result); };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}
// Used only by the sync engine: one transaction, no stamping, no outbox.
export async function batch(stores, fn) {
  const d = await open();
  const t = d.transaction(stores, 'readwrite');
  const api = {
    get: (s, id) => wrap(t.objectStore(s).get(id)),
    put: (s, o) => wrap(t.objectStore(s).put(o)),
    del: (s, id) => wrap(t.objectStore(s).delete(id)),
    byIndex: (s, ix, v) => wrap(t.objectStore(s).index(ix).getAll(v)),
    all: (s) => wrap(t.objectStore(s).getAll()),
    clear: (s) => wrap(t.objectStore(s).clear()),
  };
  const result = await fn(api);
  await done(t);
  return result;
}
export async function outboxPage(n) {
  const d = await open();
  return new Promise((res, rej) => {
    const out = [];
    const r = d.transaction('outbox').objectStore('outbox').openCursor();
    r.onsuccess = () => { const c = r.result; if (c && out.length < n) { out.push(c.value); c.continue(); } else res(out); };
    r.onerror = () => rej(r.error);
  });
}
export async function outboxCount() {
  const d = await open();
  return wrap(d.transaction('outbox').objectStore('outbox').count());
}
// Queue every shared record (first sync on a device, or after restoring a backup).
export async function enqueueAll() {
  const d = await open();
  const t = d.transaction([...SYNCED, 'outbox'], 'readwrite');
  for (const s of SYNCED) {
    const r = t.objectStore(s).getAll();
    r.onsuccess = () => {
      for (const o of r.result) {
        if (s === 'kv' && o.k !== 'settings') continue;
        t.objectStore('outbox').put(outboxRow(s, s === 'kv' ? o.k : o.id));
      }
    };
  }
  await done(t);
  changed();
}

export async function kvGet(k, dflt = null) {
  const r = await get('kv', k);
  return r ? r.v : dflt;
}
export const kvSet = (k, v) => put('kv', { k, v });

export async function exportAll() {
  const out = { app: 'tengesa-pos', version: 1, exportedAt: new Date().toISOString(), data: {} };
  for (const s of STORES) out.data[s] = await all(s);
  return out;
}
export async function importAll(dump) {
  if (!dump || dump.app !== 'tengesa-pos' || !dump.data) throw new Error('This is not a Tengesa backup file.');
  const d = await open();
  await new Promise((resolve, reject) => {
    const t = d.transaction(STORES, 'readwrite');
    for (const s of STORES) {
      if (!dump.data[s] || s === 'outbox') continue;
      const os = t.objectStore(s);
      if (s === 'kv') {
        // keep this device's license/identity, restore everything else
        for (const row of dump.data[s]) if (!LOCAL_KV.includes(row.k)) os.put(row);
      } else {
        os.clear();
        for (const row of dump.data[s]) os.put(row);
      }
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  await kvSet('syncCursor', 0); // re-read the shop's data; newer edits from other tills win
  await enqueueAll();           // and share the restored records
}
export async function wipeAll(everything = false) {
  const d = await open();
  const kvKeys = everything ? await all('kv') : [];
  await new Promise((resolve, reject) => {
    const t = d.transaction(STORES, 'readwrite');
    for (const s of STORES) {
      if (s === 'kv') { for (const row of kvKeys) if (!LOCAL_KV.includes(row.k)) t.objectStore('kv').delete(row.k); continue; }
      if (s === 'users' && !everything) continue; // "Start fresh" keeps staff PINs and settings
      t.objectStore(s).clear();
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}
