// Tengesa POS - license, payments, till sync & admin server. Zero dependencies: `node server.js` (Node 22.5+)
import './lib/quiet.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore } from './lib/store.js';
import { loadKeys, signToken } from './lib/license.js';
import { createPaynow } from './lib/paynow.js';
import { createSync } from './lib/sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const APP_DIR = path.join(__dirname, '..', 'app');
const ADMIN_DIR = path.join(__dirname, 'admin');
const DAY = 86400000;

const store = createStore(DATA_DIR);
const db = store.data;
const keys = loadKeys(DATA_DIR);
const sync = createSync(DATA_DIR);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || getOrCreateAdminPassword();
const paynow = createPaynow({
  integrationId: process.env.PAYNOW_INTEGRATION_ID,
  integrationKey: process.env.PAYNOW_INTEGRATION_KEY,
  authEmail: process.env.PAYNOW_AUTH_EMAIL,
  resultUrl: `${PUBLIC_URL}/api/paynow/result`,
  returnUrl: `${PUBLIC_URL}/?paid=1`,
});
// Demo mode: when Paynow keys are not configured, payments are simulated so you can test end-to-end.
const SIMULATE_PAYMENTS = !paynow.enabled && process.env.SIMULATE_PAYMENTS !== '0';

// ---------- helpers ----------
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function getOrCreateAdminPassword() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const f = path.join(DATA_DIR, 'admin-password.txt');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(9).toString('base64url'), { mode: 0o600 });
  const pw = fs.readFileSync(f, 'utf8').trim();
  console.log(`[admin] No ADMIN_PASSWORD set. Using password from ${f}: ${pw}`);
  return pw;
}
const rid = (prefix, n = 8) => prefix + crypto.randomBytes(n).toString('hex').toUpperCase().slice(0, n);
const now = () => Date.now();
const clean = (s, max = 120) => String(s ?? '').trim().slice(0, max);
function addMonths(ts, months) {
  const d = new Date(ts);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0); // clamp e.g. Jan 31 + 1 month
  return d.getTime();
}
const SECURITY_HEADERS = {
  // Only our own scripts can run (blocks injected code), and no other site may show our pages in a frame.
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), usb=(self), serial=(self), bluetooth=(self)',
  ...(PUBLIC_URL.startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};
function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isObj ? 'application/json' : 'text/plain',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}
async function readBody(req, limit = 1e6) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJson(req, limit) {
  const t = await readBody(req, limit);
  if (!t) return {};
  try { return JSON.parse(t); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
// The real address of whoever is calling. X-Forwarded-For is only believed when the request comes from
// a proxy on this same machine (Caddy), and then only the last entry, which that proxy added itself.
// Anything else in that header is typed by the caller and could be faked to dodge the rate limits.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function clientIp(req) {
  const peer = req.socket.remoteAddress || '';
  const xff = req.headers['x-forwarded-for'];
  if (xff && LOOPBACK.has(peer)) return String(xff).split(',').pop().trim() || peer;
  return peer;
}

// simple fixed-window rate limiter
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = now();
  let b = buckets.get(key);
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.n++;
  return b.n <= max;
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();

// ---------- licensing core ----------
function planOf(shop) { return db.settings.plans[shop.plan] || db.settings.plans.starter; }
function deviceLimit(shop) { return shop.deviceLimit || planOf(shop).devices || 1; }
function activeDevices(shop) { return Object.values(shop.devices).filter((d) => !d.revoked); }

function shopState(shop) {
  const t = now();
  if (shop.status === 'suspended') return 'suspended';
  if (shop.paidUntil + db.settings.graceDays * DAY < t) return 'expired';
  if (shop.paidUntil < t) return 'grace';
  return shop.isTrial ? 'trial' : 'active';
}

function lockReason(shop, did) {
  if (!shop) return { reason: 'unknown_shop', message: 'This shop account was not found. Contact support.' };
  const st = shopState(shop);
  if (st === 'suspended') return { reason: 'suspended', message: shop.lockMessage || 'This account has been suspended. Please contact support.' };
  const dev = shop.devices[did];
  if (!dev) return { reason: 'unknown_device', message: 'This device is not registered to the shop.' };
  if (dev.revoked) return { reason: 'device_revoked', message: 'This device has been removed from the shop account.' };
  if (st === 'expired') {
    return {
      reason: shop.isTrial ? 'trial_ended' : 'expired',
      message: shop.isTrial ? 'Your free trial has ended. Subscribe to keep selling.' : 'Your subscription has expired. Pay to continue.',
    };
  }
  return null;
}

function issueToken(shop, did, { offline = false } = {}) {
  const t = now();
  const hardEnd = shop.paidUntil + db.settings.graceDays * DAY;
  const exp = offline ? hardEnd : Math.min(hardEnd, t + db.settings.offlineDays * DAY);
  return signToken(keys.privateKey, {
    v: 1, sid: shop.id, did, biz: shop.name, plan: shop.plan, trial: !!shop.isTrial,
    pu: shop.paidUntil, exp, iat: t, ke: shop.killEpoch || 0, off: offline ? 1 : 0,
  });
}

function publicShop(shop) {
  return {
    id: shop.id, name: shop.name, plan: shop.plan, planName: planOf(shop).name,
    isTrial: !!shop.isTrial, paidUntil: shop.paidUntil, state: shopState(shop),
    deviceLimit: deviceLimit(shop), devicesUsed: activeDevices(shop).length,
    tills: Object.fromEntries(Object.entries(shop.devices).filter(([, d]) => !d.revoked).map(([id, d]) => [id, d.name || 'Till'])),
  };
}
// The app version this server hands out (read from the app files, so a deploy updates it).
let appVer = { v: '', at: 0 };
function latestAppVersion() {
  if (Date.now() - appVer.at > 60000) {
    try { appVer = { v: (fs.readFileSync(path.join(APP_DIR, 'js', 'license.js'), 'utf8').match(/APP_VERSION = '([^']+)'/) || [])[1] || '', at: Date.now() }; } catch { appVer.at = Date.now(); }
  }
  return appVer.v;
}
function publicInfo() {
  const s = db.settings;
  return {
    appVersion: latestAppVersion(),
    support: { name: s.supportName, phone: s.supportPhone },
    broadcast: s.broadcast || '',
    plans: s.plans,
    yearlyMonthsCharged: s.yearlyMonthsCharged,
    payments: { live: paynow.enabled, simulated: SIMULATE_PAYMENTS },
    serverTime: now(),
  };
}
function priceFor(planKey, months) {
  const plan = db.settings.plans[planKey];
  if (!plan) return null;
  const m = Number(months);
  if (![1, 3, 6, 12].includes(m)) return null;
  const charged = m === 12 ? db.settings.yearlyMonthsCharged : m;
  return Math.round(plan.price * charged * 100) / 100;
}

function extendShop(shop, months, planKey) {
  const base = Math.max(now(), shop.paidUntil || 0);
  if (planKey && db.settings.plans[planKey]) shop.plan = planKey;
  shop.paidUntil = addMonths(base, months);
  shop.isTrial = false;
}

function applyPayment(pay, extra = {}) {
  if (pay.status === 'paid') return false;
  const shop = db.shops[pay.shopId];
  if (!shop) return false;
  Object.assign(pay, extra, { status: 'paid', paidAt: now() });
  extendShop(shop, pay.months, pay.plan);
  store.save();
  console.log(`[pay] ${shop.name} paid $${pay.amount} for ${pay.months}m (${pay.source})`);
  return true;
}

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function newDeviceKey(dev) {
  const key = crypto.randomBytes(24).toString('base64url');
  dev.keyHash = sha(key);
  return key;
}
// Only the shop's own devices (holding their secret key) may read or write its synced data.
function deviceAuth(b) {
  const shop = db.shops[clean(b.shopId, 20)];
  const dev = shop && shop.devices[clean(b.deviceId, 64)];
  if (!dev || dev.revoked || !dev.keyHash || !b.deviceKey) return null;
  const a = Buffer.from(dev.keyHash), e = Buffer.from(sha(b.deviceKey));
  return a.length === e.length && crypto.timingSafeEqual(a, e) ? shop : null;
}

function registerDevice(shop, did, info = {}) {
  if (shop.devices[did] && !shop.devices[did].revoked) return { ok: true, key: newDeviceKey(shop.devices[did]) };
  if (activeDevices(shop).length >= deviceLimit(shop)) {
    return { ok: false, error: `Your plan allows ${deviceLimit(shop)} device(s). Upgrade or remove a device first.` };
  }
  shop.devices[did] = { name: clean(info.deviceName, 60) || 'Device', ua: clean(info.ua, 200), appVersion: clean(info.appVersion, 20), firstSeen: now(), lastSeen: now(), revoked: false };
  return { ok: true, key: newDeviceKey(shop.devices[did]) };
}

// ---------- app API ----------
const api = {
  'GET /api/info': async () => publicInfo(),

  'POST /api/register': async (req) => {
    if (!rateLimit('reg:' + clientIp(req), 10, 3600000)) return [429, { error: 'Too many sign-ups from this network. Try later.' }];
    const b = await readJson(req);
    const did = clean(b.deviceId, 64);
    const name = clean(b.businessName, 80);
    const phone = clean(b.phone, 20);
    if (!did || !name || !phone) return [400, { error: 'Business name, phone and device are required.' }];
    // A till that belongs to a switched-off or unpaid shop can't just start a new free trial.
    const digits = (x) => String(x || '').replace(/\D/g, '').replace(/^263/, '0');
    const old = Object.values(db.shops).filter((s) => s.devices[did] || (digits(s.phone).length >= 9 && digits(s.phone) === digits(phone)));
    const blocked = old.find((s) => s.devices[did] && !s.devices[did].revoked && lockReason(s, did));
    if (blocked) return [403, { error: 'This till belongs to a shop that is switched off. Pay to switch it back on, or contact support.' }];
    const id = rid('S', 8);
    const t = now();
    const shop = {
      id, name, phone, owner: clean(b.ownerName, 80), email: clean(b.email, 120), city: clean(b.city, 60),
      type: clean(b.businessType, 40), plan: 'starter', status: 'active', isTrial: true,
      paidUntil: t + (old.length ? 0 : db.settings.trialDays) * DAY, createdAt: t, devices: {}, killEpoch: 0, notes: old.length ? `No free trial: this phone or till already had shop ${old.map((s) => s.id).join(', ')}.` : '',
      lastCheckin: t, usage: {},
    };
    const { key } = registerDevice(shop, did, b);
    db.shops[id] = shop;
    store.save();
    console.log(`[register] ${name} (${phone}) ${id}`);
    return { ok: true, shopId: id, deviceKey: key, token: issueToken(shop, did), shop: publicShop(shop), ...publicInfo() };
  },

  // App calls this on start and every minute while online. This is how the kill switch reaches devices.
  'POST /api/checkin': async (req) => {
    const b = await readJson(req);
    const shop = db.shops[clean(b.shopId, 20)];
    const did = clean(b.deviceId, 64);
    const lock = lockReason(shop, did);
    if (shop && shop.devices[did]) {
      shop.devices[did].lastSeen = now();
      if (b.appVersion) shop.devices[did].appVersion = clean(b.appVersion, 20);
    }
    if (shop) {
      shop.lastCheckin = now();
      if (b.usage && typeof b.usage === 'object') {
        shop.usage = {
          products: Number(b.usage.products) || 0, salesToday: Number(b.usage.salesToday) || 0,
          sales30: Number(b.usage.sales30) || 0, at: now(),
        };
      }
      store.save();
    }
    if (lock) return { ok: false, lock: true, ...lock, shop: shop ? publicShop(shop) : null, ...publicInfo() };
    // Devices from before sync existed (or set up with an offline licence) get their sync key on first check-in.
    const extra = {};
    if (!shop.devices[did].keyHash) { extra.deviceKey = newDeviceKey(shop.devices[did]); store.save(); }
    return { ok: true, token: issueToken(shop, did), shop: publicShop(shop), ...extra, ...publicInfo() };
  },

  // Owner generates a code on device #1 so device #2 can join the same shop.
  'POST /api/link-code': async (req) => {
    const b = await readJson(req);
    // Needs this till's secret key, not just its IDs: the IDs are printed on offline licences.
    const shop = deviceAuth(b);
    if (!shop) return [401, { error: 'This till could not prove it belongs to the shop. Go online, wait a minute and try again.' }];
    if (lockReason(shop, clean(b.deviceId, 64))) return [403, { error: 'Not allowed.' }];
    const code = String(crypto.randomInt(100000, 999999));
    shop.linkCode = { code, exp: now() + 15 * 60000 };
    store.save();
    return { ok: true, code, expiresInMinutes: 15 };
  },

  // A till proves it belongs to the shop (secret key) and gives the one-time code from support.
  'POST /api/pin-reset': async (req) => {
    if (!rateLimit('pinreset:' + clientIp(req), 10, 600000)) return [429, { error: 'Too many attempts. Wait 10 minutes.' }];
    const b = await readJson(req);
    const shop = deviceAuth(b);
    if (!shop) return [401, { error: 'This till could not prove it belongs to the shop. Connect to the internet and try again.' }];
    const r = shop.pinReset;
    if (!r || r.exp < now()) return [400, { error: 'There is no reset code waiting for this shop (or it expired). Ask support for a new one.' }];
    const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const a = Buffer.from(r.hash), e = Buffer.from(sha(code));
    if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) {
      r.tries = (r.tries || 0) + 1;
      if (r.tries >= 5) delete shop.pinReset; // too many wrong tries: the code is cancelled
      store.save();
      return [400, { error: shop.pinReset ? `Wrong code. ${5 - r.tries} tries left.` : 'Wrong code too many times. Ask support for a new code.' }];
    }
    delete shop.pinReset;
    store.save();
    console.log(`[pin] PIN reset used by ${shop.id} on ${clean(b.deviceId, 64)}`);
    return { ok: true };
  },

  'POST /api/link-device': async (req) => {
    if (!rateLimit('link:' + clientIp(req), 10, 600000)) return [429, { error: 'Too many attempts. Wait 10 minutes.' }];
    const b = await readJson(req);
    const code = clean(b.code, 10);
    const did = clean(b.deviceId, 64);
    if (!rateLimit('link:all', 300, 600000)) return [429, { error: 'Too many attempts. Wait 10 minutes.' }];
    const shop = Object.values(db.shops).find((s) => s.linkCode && s.linkCode.code === code && s.linkCode.exp > now());
    if (!shop || !did) return [400, { error: 'Code is wrong or has expired.' }];
    const r = registerDevice(shop, did, b);
    if (!r.ok) return [400, { error: r.error }];
    shop.linkCode = null;
    store.save();
    const lock = lockReason(shop, did);
    if (lock) return { ok: false, lock: true, ...lock, shopId: shop.id, deviceKey: r.key };
    return { ok: true, shopId: shop.id, deviceKey: r.key, token: issueToken(shop, did), shop: publicShop(shop), ...publicInfo() };
  },

  // Voucher codes you sell for cash / EcoCash-to-your-number (generated in admin).
  'POST /api/redeem': async (req) => {
    if (!rateLimit('redeem:' + clientIp(req), 15, 600000)) return [429, { error: 'Too many attempts. Wait 10 minutes.' }];
    const b = await readJson(req);
    const shop = db.shops[clean(b.shopId, 20)];
    const did = clean(b.deviceId, 64);
    const code = clean(b.code, 40).toUpperCase().replace(/\s+/g, '');
    const v = db.vouchers[code];
    if (!shop || !shop.devices[did]) return [400, { error: 'Shop not found.' }];
    if (!v) return [400, { error: 'That code is not valid.' }];
    if (v.redeemedBy) return [400, { error: 'That code has already been used.' }];
    if (shop.status === 'suspended') return [403, { error: shop.lockMessage || 'Account suspended. Contact support.' }];
    v.redeemedBy = shop.id; v.redeemedAt = now();
    const pay = { id: rid('P', 10), shopId: shop.id, plan: v.plan, months: v.months, amount: v.price || 0, method: 'voucher', source: 'voucher', ref: code, status: 'pending', createdAt: now() };
    db.payments[pay.id] = pay;
    applyPayment(pay);
    return { ok: true, token: issueToken(shop, did), shop: publicShop(shop), ...publicInfo() };
  },

  'POST /api/pay': async (req) => {
    if (!rateLimit('pay:' + clientIp(req), 20, 600000)) return [429, { error: 'Too many payment attempts. Wait a few minutes.' }];
    const b = await readJson(req);
    const shop = db.shops[clean(b.shopId, 20)];
    const did = clean(b.deviceId, 64);
    if (!shop || !shop.devices[did] || shop.devices[did].revoked) return [400, { error: 'Shop not found.' }];
    if (shop.status === 'suspended') return [403, { error: shop.lockMessage || 'Account suspended. Contact support.' }];
    const plan = clean(b.plan, 20);
    const months = Number(b.months);
    const amount = priceFor(plan, months);
    if (amount == null) return [400, { error: 'Choose a valid plan and period.' }];
    const method = ['ecocash', 'onemoney', 'innbucks', 'web'].includes(b.method) ? b.method : null;
    if (!method) return [400, { error: 'Choose a payment method.' }];
    let phone = clean(b.phone, 20).replace(/\D/g, '');
    if (phone.startsWith('263')) phone = '0' + phone.slice(3);
    if (method !== 'web' && !/^07\d{8}$/.test(phone)) return [400, { error: 'Enter a valid mobile number e.g. 0771234567.' }];
    const pay = { id: rid('P', 10), shopId: shop.id, plan, months, amount, method, phone, source: 'paynow', status: 'pending', createdAt: now() };
    db.payments[pay.id] = pay;

    if (SIMULATE_PAYMENTS) {
      pay.source = 'simulated';
      pay.simulateAt = now() + 6000;
      store.save();
      return { ok: true, paymentId: pay.id, simulated: true, instructions: 'DEMO MODE: no real money. Payment will confirm in a few seconds.' };
    }
    if (!paynow.enabled) return [503, { error: 'Online payments are not set up yet. Contact support to pay.' }];
    const r = await paynow.initiate({
      reference: pay.id, amount, method, phone, email: shop.email,
      info: `Tengesa POS ${db.settings.plans[plan].name} x${months}m - ${shop.name}`,
    });
    if (!r.ok) { pay.status = 'failed'; pay.error = r.error; store.save(); return [502, { error: r.error }]; }
    pay.pollUrl = r.pollUrl;
    store.save();
    return { ok: true, paymentId: pay.id, redirectUrl: r.redirectUrl, instructions: r.instructions, innbucksCode: r.innbucksCode };
  },

  'POST /api/pay/status': async (req) => {
    const b = await readJson(req);
    const pay = db.payments[clean(b.paymentId, 20)];
    const did = clean(b.deviceId, 64);
    if (!pay || pay.shopId !== clean(b.shopId, 20)) return [404, { error: 'Payment not found.' }];
    if (pay.status === 'pending') {
      if (pay.source === 'simulated' && now() >= pay.simulateAt) applyPayment(pay);
      else if (pay.pollUrl) {
        try {
          const r = await paynow.poll(pay.pollUrl);
          if (r.valid && r.paid && Math.abs(r.amount - pay.amount) < 0.01) applyPayment(pay, { paynowRef: r.paynowReference });
          else if (r.valid && r.failed) { pay.status = 'failed'; pay.error = r.status; store.save(); }
        } catch (e) { console.warn('[pay] poll failed', e.message); }
      }
    }
    const shop = db.shops[pay.shopId];
    const out = { ok: true, status: pay.status, error: pay.error || null };
    if (pay.status === 'paid' && shop && !lockReason(shop, did)) Object.assign(out, { token: issueToken(shop, did), shop: publicShop(shop) });
    return out;
  },

  // Till sync: push this device's changes, get everyone else's since `cursor`.
  'POST /api/sync': async (req) => {
    const b = await readJson(req, 8e6);
    const shop = deviceAuth(b);
    if (!shop) return [401, { error: 'This device is not allowed to sync. Go online so it can check in.' }];
    const did = clean(b.deviceId, 64);
    const lock = lockReason(shop, did);
    if (lock) return [403, { lock: true, ...lock }];
    const changes = Array.isArray(b.changes) ? b.changes.slice(0, 1000) : [];
    if (changes.length) sync.push(shop.id, did, changes);
    shop.devices[did].lastSync = now();
    return { ok: true, accepted: changes.length, ...sync.pull(shop.id, b.cursor) };
  },

  // "Start fresh": wipes the shop's synced data; every till clears itself at its next sync.
  'POST /api/sync/reset': async (req) => {
    const b = await readJson(req);
    const shop = deviceAuth(b);
    if (!shop) return [401, { error: 'Not allowed.' }];
    const epoch = sync.reset(shop.id, !!b.full);
    console.log(`[sync] ${shop.name} ${b.full ? 'restored a backup' : 'reset its data'} (epoch ${epoch})`);
    return { ok: true, epoch };
  },

  // Paynow server-to-server notification
  'POST /api/paynow/result': async (req) => {
    const r = paynow.parseResult(await readBody(req));
    const pay = r.reference && db.payments[r.reference];
    if (r.valid && pay && pay.status === 'pending') {
      if (r.paid && Math.abs(r.amount - pay.amount) < 0.01) applyPayment(pay, { paynowRef: r.paynowReference });
      else if (r.failed) { pay.status = 'failed'; pay.error = r.status; store.save(); }
    }
    return [200, 'OK'];
  },
};

// ---------- admin API (your kill switch) ----------
const sessions = new Map();
function adminAuth(req) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
  const exp = sessions.get(tok);
  if (!exp || exp < now()) { sessions.delete(tok); return false; }
  return true;
}
function adminShopRow(s) {
  const pays = Object.values(db.payments).filter((p) => p.shopId === s.id && p.status === 'paid');
  return {
    ...s, state: shopState(s), planName: planOf(s).name, deviceLimitEff: deviceLimit(s),
    devicesActive: activeDevices(s).length, totalPaid: pays.reduce((a, p) => a + (p.amount || 0), 0), linkCode: undefined, pinReset: undefined, pinResetWaiting: !!(s.pinReset && s.pinReset.exp > now()),
    synced: sync.stats(s.id),
    devices: Object.fromEntries(Object.entries(s.devices).map(([k, d]) => [k, { ...d, keyHash: undefined }])),
  };
}
function findShop(id) {
  const s = db.shops[id];
  if (!s) throw Object.assign(new Error('Shop not found'), { status: 404 });
  return s;
}

const admin = {
  'POST /api/admin/login': async (req) => {
    if (!rateLimit('adm:' + clientIp(req), 8, 600000)) return [429, { error: 'Too many attempts. Wait 10 minutes.' }];
    const b = await readJson(req);
    const a = crypto.createHash('sha256').update(String(b.password || '')).digest();
    const e = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
    if (!crypto.timingSafeEqual(a, e)) return [401, { error: 'Wrong password' }];
    const tok = crypto.randomBytes(24).toString('hex');
    sessions.set(tok, now() + 12 * 3600000);
    return { ok: true, token: tok };
  },
  'GET /api/admin/overview': async () => {
    const shops = Object.values(db.shops);
    const pays = Object.values(db.payments).filter((p) => p.status === 'paid');
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const count = (st) => shops.filter((s) => shopState(s) === st).length;
    const mrr = shops.filter((s) => ['active', 'grace'].includes(shopState(s))).reduce((a, s) => a + (planOf(s).price || 0), 0);
    return {
      shops: shops.length, active: count('active'), trial: count('trial'), grace: count('grace'),
      expired: count('expired'), suspended: count('suspended'), mrr,
      revenueMonth: pays.filter((p) => p.paidAt >= monthStart.getTime()).reduce((a, p) => a + (p.amount || 0), 0),
      revenueAll: pays.reduce((a, p) => a + (p.amount || 0), 0),
      onlineNow: shops.filter((s) => now() - (s.lastCheckin || 0) < 5 * 60000).length,
      payments: { live: paynow.enabled, simulated: SIMULATE_PAYMENTS },
    };
  },
  'GET /api/admin/shops': async () => Object.values(db.shops).sort((a, b) => b.createdAt - a.createdAt).map(adminShopRow),
  'GET /api/admin/payments': async () => Object.values(db.payments).sort((a, b) => b.createdAt - a.createdAt).slice(0, 1000)
    .map((p) => ({ ...p, shopName: db.shops[p.shopId]?.name || '(deleted)', pollUrl: undefined })),
  'GET /api/admin/vouchers': async () => Object.values(db.vouchers).sort((a, b) => b.createdAt - a.createdAt)
    .map((v) => ({ ...v, shopName: v.redeemedBy ? db.shops[v.redeemedBy]?.name : null })),
  'GET /api/admin/settings': async () => db.settings,

  'POST /api/admin/settings': async (req) => {
    const b = await readJson(req);
    const s = db.settings;
    for (const k of ['trialDays', 'graceDays', 'offlineDays', 'yearlyMonthsCharged']) if (b[k] != null) s[k] = Math.max(0, Number(b[k]) || 0);
    if (s.offlineDays < 1) s.offlineDays = 1;
    for (const k of ['supportName', 'supportPhone', 'broadcast']) if (b[k] != null) s[k] = clean(b[k], 300);
    if (b.plans && typeof b.plans === 'object') {
      for (const [k, p] of Object.entries(b.plans)) {
        if (!s.plans[k]) continue;
        s.plans[k] = { name: clean(p.name, 30) || s.plans[k].name, price: Number(p.price) || 0, devices: Math.max(1, Number(p.devices) || 1), desc: clean(p.desc, 80) };
      }
    }
    store.save();
    return { ok: true, settings: s };
  },

  // Body: { action, ... }. Actions are the switches you control.
  'POST /api/admin/shop': async (req) => {
    const b = await readJson(req);
    const s = findShop(clean(b.shopId, 20));
    switch (b.action) {
      case 'suspend': // KILL SWITCH: every device of this shop locks on its next check-in (within ~1 minute if online)
        s.status = 'suspended';
        s.lockMessage = clean(b.message, 300);
        s.killEpoch = (s.killEpoch || 0) + 1;
        break;
      case 'unsuspend':
        s.status = 'active'; s.lockMessage = '';
        break;
      case 'extend': {
        const months = Math.min(36, Math.max(1, Number(b.months) || 1));
        const pay = {
          id: rid('P', 10), shopId: s.id, plan: db.settings.plans[b.plan] ? b.plan : s.plan, months,
          amount: Number(b.amount) || 0, method: clean(b.method, 30) || 'manual', source: 'manual', ref: clean(b.ref, 60),
          status: 'pending', createdAt: now(),
        };
        db.payments[pay.id] = pay;
        applyPayment(pay);
        break;
      }
      case 'setPaidUntil': {
        const t = new Date(b.date).getTime();
        if (!t) throw Object.assign(new Error('Bad date'), { status: 400 });
        s.paidUntil = t; s.isTrial = !!b.trial;
        break;
      }
      case 'expireNow': // log out unpaid shop immediately: pushes expiry into the past beyond grace
        s.paidUntil = now() - (db.settings.graceDays + 1) * DAY;
        s.killEpoch = (s.killEpoch || 0) + 1;
        break;
      case 'plan':
        if (db.settings.plans[b.plan]) s.plan = b.plan;
        s.deviceLimit = Number(b.deviceLimit) > 0 ? Number(b.deviceLimit) : null;
        break;
      case 'revokeDevice':
        if (s.devices[b.deviceId]) { s.devices[b.deviceId].revoked = true; s.killEpoch = (s.killEpoch || 0) + 1; }
        break;
      case 'restoreDevice':
        if (s.devices[b.deviceId]) s.devices[b.deviceId].revoked = false;
        break;
      case 'deleteDevice':
        delete s.devices[b.deviceId];
        break;
      case 'offlineLicense': { // long-lived license for shops with no internet; send via WhatsApp/SMS
        const did = clean(b.deviceId, 64);
        if (!did) throw Object.assign(new Error('Device ID required'), { status: 400 });
        if (!s.devices[did]) s.devices[did] = { name: 'Offline device', firstSeen: now(), lastSeen: 0, revoked: false };
        store.save();
        return { ok: true, license: `${s.id}~${did}~${issueToken(s, did, { offline: true })}` };
      }
      case 'pinResetCode': { // the owner forgot their PIN: a one-time code, valid 24 hours, that only this shop's tills can use
        const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
        const raw = Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
        s.pinReset = { hash: sha(raw), exp: now() + DAY, tries: 0 };
        store.save();
        console.log(`[admin] PIN reset code made for ${s.id}`);
        return { ok: true, code: raw.slice(0, 4) + '-' + raw.slice(4), expiresHours: 24 };
      }
      case 'notes':
        s.notes = clean(b.notes, 2000);
        for (const k of ['name', 'owner', 'phone', 'email', 'city']) if (b[k] != null) s[k] = clean(b[k], 120);
        break;
      case 'delete':
        sync.reset(s.id);
        delete db.shops[s.id];
        store.save();
        return { ok: true };
      default:
        throw Object.assign(new Error('Unknown action'), { status: 400 });
    }
    store.save();
    return { ok: true, shop: adminShopRow(s) };
  },

  'POST /api/admin/vouchers': async (req) => {
    const b = await readJson(req);
    const plan = db.settings.plans[b.plan] ? b.plan : 'starter';
    const months = Math.min(36, Math.max(1, Number(b.months) || 1));
    const count = Math.min(200, Math.max(1, Number(b.count) || 1));
    const price = priceFor(plan, months) ?? db.settings.plans[plan].price * months;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const made = [];
    for (let i = 0; i < count; i++) {
      let code;
      do {
        code = 'TNG' + Array.from({ length: 12 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
      } while (db.vouchers[code]);
      db.vouchers[code] = { code, plan, months, price, note: clean(b.note, 80), createdAt: now(), redeemedBy: null, redeemedAt: null };
      made.push(code);
    }
    store.save();
    return { ok: true, codes: made };
  },
  'POST /api/admin/voucher-delete': async (req) => {
    const b = await readJson(req);
    if (db.vouchers[b.code] && !db.vouchers[b.code].redeemedBy) delete db.vouchers[b.code];
    store.save();
    return { ok: true };
  },
};

// ---------- static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain',
};
function serveStatic(req, res, root, urlPath) {
  let rel = decodeURIComponent(urlPath).replace(/\\/g, '/');
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400',
      ...SECURITY_HEADERS,
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- router ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const key = `${req.method} ${url.pathname}`;
  try {
    if (url.pathname === '/js/pubkey.js') {
      return send(res, 200, `export const PUBKEY = ${JSON.stringify(keys.publicJwk)};\n`, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' });
    }
    let handler = api[key];
    if (!handler && url.pathname.startsWith('/api/admin/')) {
      handler = admin[key];
      if (handler && key !== 'POST /api/admin/login' && !adminAuth(req)) return send(res, 401, { error: 'Login required' });
    }
    if (handler) {
      const out = await handler(req, res);
      if (Array.isArray(out) && out.length === 2 && typeof out[0] === 'number') return send(res, out[0], out[1]);
      return send(res, 200, out);
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (url.pathname === '/admin') return send(res, 301, '', { Location: '/admin/' });
    if (url.pathname.startsWith('/admin/')) return serveStatic(req, res, ADMIN_DIR, url.pathname.slice(6));
    return serveStatic(req, res, APP_DIR, url.pathname);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
  }
});

// Background: confirm pending Paynow payments in case the app closed before polling finished.
setInterval(async () => {
  const pend = Object.values(db.payments).filter((p) => p.status === 'pending' && p.pollUrl && now() - p.createdAt < 2 * DAY);
  for (const p of pend) {
    try {
      const r = await paynow.poll(p.pollUrl);
      if (r.valid && r.paid && Math.abs(r.amount - p.amount) < 0.01) applyPayment(p, { paynowRef: r.paynowReference });
      else if (r.valid && r.failed) { p.status = 'failed'; p.error = r.status; store.save(); }
    } catch { /* retry next round */ }
  }
}, 5 * 60000).unref();
setInterval(() => store.backup(), DAY).unref();
store.backup();

server.listen(PORT, process.env.HOST || undefined, () => {
  console.log(`Tengesa POS server on ${PUBLIC_URL}`);
  console.log(`  POS app:  ${PUBLIC_URL}/`);
  console.log(`  Admin:    ${PUBLIC_URL}/admin/`);
  console.log(`  Payments: ${paynow.enabled ? 'Paynow LIVE' : SIMULATE_PAYMENTS ? 'DEMO (simulated - set PAYNOW_* in .env to go live)' : 'disabled'}`);
});
