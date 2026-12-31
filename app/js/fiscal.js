// Fiscal recording, built the way ZIMRA's Fiscalisation Data Management System (FDMS)
// works, so connecting to ZIMRA later is a small last step:
//   - every till is its own fiscal device (ZIMRA gives each one a device ID);
//   - sales happen inside a fiscal day that is opened and closed;
//   - every receipt and credit note gets a day counter and a global number that never repeats;
//   - each record carries the hash of the one before it, so a deleted or edited receipt shows up.
// Until ZIMRA approves the connection, records are kept and queued ("recorded");
// the `fdms` adapter below is where the signed submission to ZIMRA goes.
import * as db from './db.js';
import { S, baseCur } from './state.js';
import { sha256 } from './util.js';

const KEY = 'fiscal';
const DEFAULT = { on: false, deviceId: '', dayNo: 0, dayOpen: false, dayOpenedAt: 0, dayCounter: 0, globalNo: 0, lastHash: '', days: [] };

export async function fiscalState() { return { ...DEFAULT, ...((await db.kvGet(KEY)) || {}) }; }
async function save(f) { await db.kvSet(KEY, f); }

// ZIMRA connection. Each method will call ZIMRA (through the Tengesa server, which holds the
// device certificates) once the shop's device is registered. Until then nothing is sent.
export const fdms = {
  connected: false,
  async openDay() { throw new Error('Not connected to ZIMRA yet'); },
  async submitReceipt() { throw new Error('Not connected to ZIMRA yet'); },
  async closeDay() { throw new Error('Not connected to ZIMRA yet'); },
};

// one record at a time, so counters and the hash chain never get mixed up
let chain = Promise.resolve();
const locked = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

const fields = (r) => [r.deviceId, r.type, r.no, r.dayNo, r.counter, r.globalNo, r.date, r.currency, r.total,
  (r.taxes || []).map((t) => `${t.cls}:${t.rate}:${t.net}:${t.tax}`).join(';'), r.prev].join('|');
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

function openDay(f, ts) {
  f.dayNo += 1; f.dayOpen = true; f.dayOpenedAt = ts; f.dayCounter = 0;
}
function summarise(f, recs, closedAt) {
  const tot = { receipts: 0, credits: 0, sales: 0, refunds: 0, vat: 0 };
  for (const r of recs) {
    if (r.type === 'credit') { tot.credits++; tot.refunds += r.total; } else { tot.receipts++; tot.sales += r.total; }
    tot.vat += (r.type === 'credit' ? -1 : 1) * (r.taxes || []).reduce((a, t) => a + t.tax, 0);
  }
  f.days = [{ no: f.dayNo, openedAt: f.dayOpenedAt, closedAt, ...tot }, ...(f.days || [])].slice(0, 90);
  f.dayOpen = false;
}

// Records of this till for one fiscal day (or all), taken from the sales themselves.
export async function fiscalRecords(dayNo = null) {
  const till = await tillId();
  const out = [];
  for (const s of await db.all('sales')) {
    for (const r of [s.fiscal, s.creditNote && s.creditNote.fiscal]) {
      if (r && r.till === till && (dayNo === null || r.dayNo === dayNo)) out.push({ ...r, sale: s });
    }
  }
  return out.sort((a, b) => a.globalNo - b.globalNo);
}
let _till;
async function tillId() { return _till || (_till = (await db.kvGet('device')) || 'D0'); }

// Give a sale (type 'sale') or a credit note (type 'credit') its fiscal record. Returns null when off.
export function fiscalise(doc, type) {
  return locked(async () => {
    const f = await fiscalState();
    if (!f.on) return null;
    const ts = doc.ts;
    if (f.dayOpen && !sameDay(f.dayOpenedAt, ts)) summarise(f, await fiscalRecords(f.dayNo), ts); // a new day: close yesterday
    if (!f.dayOpen) openDay(f, ts);
    f.dayCounter += 1; f.globalNo += 1;
    const sign = type === 'credit' ? -1 : 1;
    const taxes = Object.entries(doc.vat || {}).map(([cls, v]) => ({ cls, rate: cls === 'std' ? Number(doc.vatRate) || 0 : 0, net: sign * v.net, tax: sign * v.tax }));
    const r = {
      deviceId: f.deviceId || 'UNREGISTERED', till: await tillId(), type, no: doc.no, dayNo: f.dayNo, counter: f.dayCounter, globalNo: f.globalNo,
      date: new Date(ts).toISOString(), currency: baseCur().code, total: sign * doc.total, taxes, prev: f.lastHash,
    };
    r.hash = await sha256(fields(r));
    r.status = fdms.connected ? 'pending' : 'recorded';
    f.lastHash = r.hash;
    await save(f);
    return r;
  });
}

export const verifyCode = (r) => (r && r.hash ? r.hash.slice(0, 16).toUpperCase().match(/.{4}/g).join('-') : '');

export async function setFiscal(patch) {
  return locked(async () => { const f = await fiscalState(); Object.assign(f, patch); await save(f); return f; });
}

export function closeFiscalDay() {
  return locked(async () => {
    const f = await fiscalState();
    if (!f.dayOpen) return null;
    summarise(f, await fiscalRecords(f.dayNo), Date.now());
    await save(f);
    return f.days[0];
  });
}

// Walk this till's records in order and check that nothing was removed or changed.
export async function verifyChain() {
  const recs = await fiscalRecords();
  const problems = [];
  let prev = null;
  for (const r of recs) {
    const { sale, hash, status, ...rest } = r;
    if ((await sha256(fields(rest))) !== hash) problems.push(`${r.no}: record changed`);
    const doc = r.type === 'credit' ? sale.creditNote : sale;
    if (Math.abs(r.total) !== doc.total) problems.push(`${r.no}: amount changed`);
    if (prev) {
      if (r.prev !== prev.hash) problems.push(`${r.no}: does not follow ${prev.no}`);
      if (r.globalNo !== prev.globalNo + 1) problems.push(`Missing record before ${r.no}`);
    }
    prev = r;
  }
  return { count: recs.length, problems };
}

export async function queueCount() {
  return (await fiscalRecords()).filter((r) => r.status !== 'sent').length;
}

// Called after each sync. Sends waiting records to ZIMRA once the connection exists.
export async function submitQueue() {
  if (!fdms.connected || !navigator.onLine) return 0;
  let sent = 0;
  for (const r of await fiscalRecords()) {
    if (r.status === 'sent') continue;
    try {
      const res = await fdms.submitReceipt(r);
      const s = r.sale; const target = r.type === 'credit' ? s.creditNote.fiscal : s.fiscal;
      Object.assign(target, { status: 'sent', zimra: res });
      await db.put('sales', s);
      sent++;
    } catch { break; }
  }
  return sent;
}

export const isVatShop = () => Number(S.settings.taxRate) > 0 && !!(S.settings.vatNo || '').trim();
