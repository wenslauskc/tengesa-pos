// Till-to-till sync storage. Each shop's records live in SQLite as a change log:
// every record has a per-shop sequence number; devices pull everything after their cursor.
// Editable records use "newest edit wins" (by the record's _u timestamp).
// Ledger records (stock movements, customer account entries) are insert-only, so they always merge.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

export const SYNC_STORES = ['products', 'sales', 'customers', 'custTx', 'expenses', 'stockMoves', 'users', 'cashups', 'quotes', 'kv'];
const INSERT_ONLY = new Set(['stockMoves', 'custTx']);
const MAX_RECORD = 200_000; // bytes per record
const PAGE = 500;

export function createSync(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'sync.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS changes (
      shop TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL,
      seq INTEGER NOT NULL, updated INTEGER NOT NULL, device TEXT, deleted INTEGER NOT NULL DEFAULT 0, data TEXT,
      PRIMARY KEY (shop, store, id)
    );
    CREATE INDEX IF NOT EXISTS ix_changes_seq ON changes (shop, seq);
    CREATE TABLE IF NOT EXISTS shops (shop TEXT PRIMARY KEY, seq INTEGER NOT NULL DEFAULT 0, epoch INTEGER NOT NULL DEFAULT 0);
  `);
  // 'full' = the last reset was a restore from backup: tills drop their staff & settings too.
  try { db.exec('ALTER TABLE shops ADD COLUMN full INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
  const q = {
    shop: db.prepare('SELECT seq, epoch, full FROM shops WHERE shop = ?'),
    newShop: db.prepare('INSERT OR IGNORE INTO shops (shop) VALUES (?)'),
    bump: db.prepare('UPDATE shops SET seq = seq + 1 WHERE shop = ? RETURNING seq'),
    existing: db.prepare('SELECT updated FROM changes WHERE shop = ? AND store = ? AND id = ?'),
    upsert: db.prepare(`INSERT INTO changes (shop, store, id, seq, updated, device, deleted, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (shop, store, id) DO UPDATE SET seq = excluded.seq, updated = excluded.updated, device = excluded.device,
      deleted = excluded.deleted, data = excluded.data`),
    pull: db.prepare('SELECT store, id, seq, updated, device, deleted, data FROM changes WHERE shop = ? AND seq > ? ORDER BY seq LIMIT ?'),
    stats: db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM changes WHERE shop = ? AND deleted = 0'),
    wipe: db.prepare('DELETE FROM changes WHERE shop = ?'),
    epoch: db.prepare('UPDATE shops SET epoch = epoch + 1, full = ? WHERE shop = ? RETURNING epoch'),
  };

  function meta(shop) {
    q.newShop.run(shop);
    return q.shop.get(shop);
  }

  // changes: [{ s: store, id, u: updatedMs, d: 1|0, v: object }]
  function push(shop, device, changes) {
    let accepted = 0;
    db.exec('BEGIN');
    try {
      meta(shop);
      for (const c of changes) {
        if (!c || !SYNC_STORES.includes(c.s) || typeof c.id !== 'string' || !c.id || c.id.length > 80) continue;
        if (c.s === 'kv' && c.id !== 'settings') continue; // only shared settings sync, never licence keys
        const updated = Number(c.u) || 0;
        const data = c.d ? null : JSON.stringify(c.v ?? null);
        if (data && data.length > MAX_RECORD) continue;
        const prev = q.existing.get(shop, c.s, c.id);
        if (prev && (INSERT_ONLY.has(c.s) || prev.updated > updated)) continue; // keep the newer / original
        const { seq } = q.bump.get(shop);
        q.upsert.run(shop, c.s, c.id, seq, updated, device, c.d ? 1 : 0, data);
        accepted++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return accepted;
  }

  function pull(shop, cursor) {
    const m = meta(shop);
    let rows = q.pull.all(shop, Number(cursor) || 0, PAGE);
    const full = rows.length === PAGE;
    // Keep each answer to about 3 MB (product photos make records bigger).
    let bytes = 0, n = 0;
    for (const r of rows) { bytes += (r.data || '').length; n++; if (bytes > 3_000_000) break; }
    const trimmed = n < rows.length;
    rows = rows.slice(0, n);
    return {
      epoch: m.epoch,
      full: !!m.full,
      cursor: rows.length ? rows[rows.length - 1].seq : Math.min(Number(cursor) || 0, m.seq),
      more: full || trimmed,
      changes: rows.map((r) => ({ s: r.store, id: r.id, u: r.updated, dev: r.device, d: r.deleted ? 1 : 0, v: r.deleted ? null : JSON.parse(r.data) })),
    };
  }

  function reset(shop, full = false) {
    meta(shop);
    q.wipe.run(shop);
    return q.epoch.get(full ? 1 : 0, shop).epoch;
  }

  function stats(shop) { return q.stats.get(shop); }

  return { push, pull, reset, stats, meta };
}
