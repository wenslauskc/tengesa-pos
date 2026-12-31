// Till-to-till sync. Works offline-first: every change is saved on the device and queued in the
// outbox; when there is internet the queue is sent to the server and other tills' changes come back.
//
// How conflicts are handled:
//  - Stock and customer balances are never copied between tills. They are rebuilt from stock movements
//    and account entries, which every till keeps and which simply add up. Two tills selling the same
//    item offline both count correctly.
//  - Everything else (prices, product details, customers, staff, settings): the newest edit wins.
import * as db from './db.js';
import { submitQueue } from './fiscal.js';

const DEVICE_SETTINGS = ['printerWidth', 'autoPrint', 'autoLockMin']; // printer etc. differ per till
const EVERY = 20 * 1000;
const PAGE = 300;
const SEND_BYTES = 3_000_000; // keep each upload well under the server's 8 MB limit

export function createSync({ getIds, onApplied, onStatus, onLocked }) {
  const st = { running: false, lastSync: 0, pending: 0, error: '', online: navigator.onLine };
  let timer, soon, again = false, dirty = true;

  const status = async () => { st.pending = await db.outboxCount(); onStatus && onStatus(st); };

  // First sync on this device: make sure its existing records can be shared and merged correctly.
  // Stock and balances travel as movements, so each product's stock must equal the sum of its
  // movements (and each balance the sum of its account entries). Add an entry for any gap.
  async function reconcile() {
    const [products, moves, customers, txs] = await Promise.all([db.all('products'), db.all('stockMoves'), db.all('customers'), db.all('custTx')]);
    const sum = (list, key, val) => list.reduce((m, x) => m.set(x[key], (m.get(x[key]) || 0) + (Number(x[val]) || 0)), new Map());
    const moveSum = sum(moves, 'productId', 'qty');
    const txSum = sum(txs, 'customerId', 'amount');
    await db.tx(['stockMoves', 'custTx', 'sales', 'expenses', 'cashups'], (w) => {
      const ts = Date.now();
      for (const p of products) {
        const diff = Math.round(((p.stock || 0) - (moveSum.get(p.id) || 0)) * 1000) / 1000;
        if (p.trackStock && diff) w.put('stockMoves', { id: 'm' + ts.toString(36) + p.id, ts, productId: p.id, name: p.name, qty: diff, type: moveSum.has(p.id) ? 'correction' : 'opening', userName: 'System', after: p.stock });
      }
      for (const c of customers) {
        const diff = (c.balance || 0) - (txSum.get(c.id) || 0);
        if (diff) w.put('custTx', { id: 'c' + ts.toString(36) + c.id, customerId: c.id, ts, type: 'adjust', amount: diff, note: 'Opening balance', userName: 'System' });
      }
    });
  }

  async function initDevice(dev) {
    if (await db.kvGet('syncInit')) return;
    await reconcile();
    // Tag older records with this till (for per-till cash-up), then queue everything.
    await db.batch(['sales', 'custTx', 'expenses', 'cashups', 'stockMoves'], async (b) => {
      for (const s of ['sales', 'custTx', 'expenses', 'cashups', 'stockMoves']) {
        for (const r of await b.all(s)) if (!r.dev) { r.dev = dev; await b.put(s, r); }
      }
    });
    await db.enqueueAll();
    await db.kvSet('syncInit', true);
  }

  async function applyRemote(changes) {
    const touched = new Set();
    if (!changes.length) return touched;
    await db.batch(db.SYNCED, async (b) => {
      for (const c of changes) {
        if (!db.SYNCED.includes(c.s)) continue; // made by a newer version of the app
        const local = await b.get(c.s, c.id);
        if (c.s === 'stockMoves' || c.s === 'custTx') {
          if (local || c.d) continue; // ledger entries are added once, never changed
          await b.put(c.s, c.v);
          const [ps, key, field] = c.s === 'stockMoves' ? ['products', 'productId', 'stock'] : ['customers', 'customerId', 'balance'];
          const owner = await b.get(ps, c.v[key]);
          if (owner) {
            owner[field] = Math.round(((owner[field] || 0) + (Number(c.s === 'stockMoves' ? c.v.qty : c.v.amount) || 0)) * 1000) / 1000;
            await b.put(ps, owner);
            touched.add(ps);
          }
          touched.add(c.s);
          continue;
        }
        if (local && (local._u || 0) >= c.u) continue; // ours is newer (or the same edit)
        if (c.d) { if (local) { await b.del(c.s, c.id); touched.add(c.s); } continue; }
        let v = c.v;
        if (c.s === 'kv') {
          if (c.id !== 'settings') continue;
          const mine = (local && local.v) || {};
          v = { ...v, v: { ...v.v, ...Object.fromEntries(DEVICE_SETTINGS.filter((k) => k in mine).map((k) => [k, mine[k]])) } };
        } else if (c.s === 'products') {
          v = { ...v, stock: local ? local.stock : sumOf(await b.byIndex('stockMoves', 'productId', c.id), 'qty') };
        } else if (c.s === 'customers') {
          v = { ...v, balance: local ? local.balance : sumOf(await b.byIndex('custTx', 'customerId', c.id), 'amount') };
        }
        await b.put(c.s, v);
        touched.add(c.s);
      }
    });
    return touched;
  }
  const sumOf = (list, f) => Math.round(list.reduce((a, x) => a + (Number(x[f]) || 0), 0) * 1000) / 1000;

  // full = the owner restored a backup: drop staff & settings too, and take everything from the server.
  async function wipeForReset(epoch, full = false) {
    await db.wipeAll(full);
    await db.batch(['outbox'], (b) => b.clear('outbox'));
    await db.kvSet('syncEpoch', epoch);
    await db.kvSet('syncCursor', 0);
    await db.kvSet('syncInit', true);
    if (!full) await db.enqueueAll(); // share the staff & settings that were kept
  }

  async function serverReset(full) {
    const ids = await getIds();
    const res = await fetch('/api/sync/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopId: ids.shopId, deviceId: ids.deviceId, deviceKey: ids.deviceKey, full }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not reach the server');
    return data.epoch;
  }

  async function request(body) {
    const res = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data.lock) { onLocked && onLocked(data); throw new Error(data.message || 'Locked'); }
    if (!res.ok) throw new Error(data.error || `Sync failed (${res.status})`);
    return data;
  }

  async function run() {
    const ids = await getIds();
    if (!ids || !ids.shopId || !ids.deviceKey || !navigator.onLine) { st.online = navigator.onLine; await status(); return; }
    db.setDevice(ids.deviceId);
    await initDevice(ids.deviceId);
    if (dirty) { dirty = false; await reconcile(); }
    const allTouched = new Set();
    let wiped = false;
    for (let round = 0; round < 200; round++) {
      const box = await db.outboxPage(PAGE);
      const changes = [];
      const sent = [];
      let bytes = 0;
      for (const o of box) {
        const rec = await db.get(o.s, o.rid);
        const size = rec ? JSON.stringify(rec).length : 60;
        if (sent.length && bytes + size > SEND_BYTES) break; // photos make records big: send in smaller pieces
        bytes += size;
        sent.push(o);
        changes.push(rec ? { s: o.s, id: o.rid, u: rec._u || 0, d: 0, v: rec } : { s: o.s, id: o.rid, u: Math.floor(o.t), d: 1 });
      }
      const cursor = (await db.kvGet('syncCursor')) || 0;
      const r = await request({ shopId: ids.shopId, deviceId: ids.deviceId, deviceKey: ids.deviceKey, cursor, changes });
      // Remove only outbox rows that were not edited again while we were sending.
      await db.batch(['outbox'], async (b) => {
        for (const o of sent) { const cur = await b.get('outbox', o.id); if (cur && cur.t === o.t) await b.del('outbox', o.id); }
      });
      const epoch = await db.kvGet('syncEpoch');
      if (epoch == null) await db.kvSet('syncEpoch', r.epoch);
      else if (epoch !== r.epoch) { // owner pressed "Start fresh" on another till
        await wipeForReset(r.epoch, r.full);
        wiped = true;
        continue;
      }
      (await applyRemote(r.changes)).forEach((s) => allTouched.add(s));
      await db.kvSet('syncCursor', r.cursor);
      if (!r.more && (await db.outboxCount()) === 0) break;
    }
    st.lastSync = Date.now();
    st.error = '';
    st.online = true;
    await status();
    if (allTouched.size || wiped) onApplied && onApplied({ stores: allTouched, wiped });
  }

  async function syncNow() {
    if (st.running) { again = true; return; }
    st.running = true;
    try { await run(); submitQueue().catch(() => {}); } catch (e) { st.error = e.message; st.online = navigator.onLine; await status(); } finally {
      st.running = false;
      if (again) { again = false; setTimeout(syncNow, 500); }
    }
  }

  return {
    state: st,
    syncNow,
    start() {
      db.onLocalChange((stores) => {
        if (stores && stores.some((x) => x === 'products' || x === 'customers')) dirty = true; clearTimeout(soon); soon = setTimeout(syncNow, 1500); status(); });
      clearInterval(timer);
      timer = setInterval(syncNow, EVERY);
      window.addEventListener('online', syncNow);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
      syncNow();
    },
    // Owner's "Start fresh": wipe this shop on every till.
    async resetShop() {
      await wipeForReset(await serverReset(false));
    },
    // Restore a backup on EVERY till: the server forgets the shop's data, this till loads the backup
    // and sends it up, and the other tills clear themselves and download it.
    async restoreShop(dump) {
      const epoch = await serverReset(true);
      await db.batch(['outbox'], (b) => b.clear('outbox'));
      await db.importAll(dump); // replaces this till's data and queues all of it to send
      await db.kvSet('syncEpoch', epoch);
      await db.kvSet('syncInit', true);
    },
    async linked() { const ids = await getIds(); return !!(ids && ids.shopId && ids.deviceKey); },
    status,
  };
}
