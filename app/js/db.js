// IndexedDB storage: all shop data lives on the device, so the till works with no internet.
const DB_NAME = 'tengesa';
const DB_VERSION = 1;
export const STORES = ['products', 'sales', 'customers', 'custTx', 'expenses', 'stockMoves', 'users', 'held', 'cashups', 'kv'];
const INDEXED = { sales: ['ts'], custTx: ['customerId', 'ts'], expenses: ['ts'], stockMoves: ['ts', 'productId'], cashups: ['ts'] };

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
export async function put(store, obj) {
  const d = await open();
  return wrap(d.transaction(store, 'readwrite').objectStore(store).put(obj));
}
export async function del(store, id) {
  const d = await open();
  return wrap(d.transaction(store, 'readwrite').objectStore(store).delete(id));
}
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
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, 'readwrite');
    const api = { put: (s, o) => t.objectStore(s).put(o), del: (s, id) => t.objectStore(s).delete(id) };
    let result;
    try { result = fn(api); } catch (e) { t.abort(); reject(e); return; }
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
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
      if (!dump.data[s]) continue;
      const os = t.objectStore(s);
      if (s === 'kv') {
        // keep this device's license/identity, restore everything else
        for (const row of dump.data[s]) if (!['license', 'device', 'shopId', 'clockMax'].includes(row.k)) os.put(row);
      } else {
        os.clear();
        for (const row of dump.data[s]) os.put(row);
      }
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}
export async function wipeAll() {
  const d = await open();
  await new Promise((resolve, reject) => {
    const t = d.transaction(STORES, 'readwrite');
    for (const s of STORES) {
      if (s === 'kv') continue;
      t.objectStore(s).clear();
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}
