// License client. The license is a token signed by your server. The app checks the signature
// offline with the public key, so a shop can trade without internet until the token expires.
// Online, the app checks in every minute; if you press the kill switch, the device locks right away.
import { PUBKEY } from './pubkey.js';
import { kvGet, kvSet } from './db.js';

export const APP_VERSION = '1.8.0';
const CHECKIN_EVERY = 60 * 1000;
let pubKeyP;
function pubKey() {
  if (!pubKeyP) pubKeyP = crypto.subtle.importKey('jwk', PUBKEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return pubKeyP;
}
const b64uToBytes = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

export async function verifyToken(token) {
  try {
    const raw = String(token || '').trim().split('~').pop(); // accept "SID~DID~token" offline licenses too
    const [body, sig] = raw.split('.');
    if (!body || !sig) return null;
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await pubKey(), b64uToBytes(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    return { token: raw, ...JSON.parse(new TextDecoder().decode(b64uToBytes(body))) };
  } catch { return null; }
}

export async function deviceId() {
  let id = await kvGet('device');
  if (!id) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const a = crypto.getRandomValues(new Uint8Array(10));
    id = 'D' + [...a].map((b) => alphabet[b % alphabet.length]).join('');
    await kvSet('device', id);
  }
  return id;
}

async function api(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let data = {};
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok && !data.lock) throw new Error(data.error || `Server error (${res.status})`);
  return data;
}

// Reasons the app can be locked
export const LOCK_TEXT = {
  none: '',
  unregistered: 'Set up your shop to begin.',
  trial_ended: 'Your free trial has ended. Subscribe to keep selling.',
  expired: 'Your subscription has expired. Pay to continue using the till.',
  suspended: 'This account has been suspended. Please contact support.',
  device_revoked: 'This device has been removed from the shop account.',
  unknown_device: 'This device is not registered to the shop.',
  unknown_shop: 'This shop account was not found. Contact support.',
  checkin_needed: 'Connect to the internet once so we can confirm your subscription.',
  clock: 'Your phone date/time looks wrong. Fix the date & time, then connect to the internet.',
  bad_license: 'License could not be verified. Connect to the internet.',
};

export function createLicense({ onChange }) {
  const L = {
    status: 'none', // 'ok' | 'locked'
    reason: 'unregistered',
    message: '',
    claims: null,
    shop: null,
    info: null, // plans, support, broadcast from server
    shopId: null,
    deviceId: null,
    online: navigator.onLine,
    lastCheckin: 0,
  };
  let timer;

  async function clockOk() {
    // Detect phones whose clock was moved back to cheat the expiry date.
    const max = (await kvGet('clockMax')) || 0;
    const t = Date.now();
    if (t + 2 * 3600 * 1000 < max) return false;
    if (t > max) await kvSet('clockMax', t);
    return true;
  }

  async function evaluate() {
    L.deviceId = await deviceId();
    L.shopId = await kvGet('shopId');
    L.info = (await kvGet('serverInfo')) || L.info;
    L.shop = (await kvGet('shopInfo')) || L.shop;
    const lic = await kvGet('license');
    const prev = L.status + L.reason;
    if (!L.shopId) Object.assign(L, { status: 'locked', reason: 'unregistered', claims: null });
    else if (await kvGet('lockReason')) {
      Object.assign(L, { status: 'locked', reason: await kvGet('lockReason'), message: (await kvGet('lockMessage')) || '' });
    } else if (!(await clockOk())) Object.assign(L, { status: 'locked', reason: 'clock' });
    else {
      const c = lic && (await verifyToken(lic));
      if (!c || c.did !== L.deviceId || c.sid !== L.shopId) Object.assign(L, { status: 'locked', reason: lic ? 'bad_license' : 'checkin_needed', claims: null });
      else if (c.exp < Date.now()) {
        // Paid period over -> must pay. Paid period still running -> just needs to go online once.
        const reason = c.pu < Date.now() ? (c.trial ? 'trial_ended' : 'expired') : 'checkin_needed';
        Object.assign(L, { status: 'locked', reason, claims: c });
      } else Object.assign(L, { status: 'ok', reason: 'none', message: '', claims: c });
    }
    if (prev !== L.status + L.reason) onChange(L);
    return L;
  }

  async function adopt(r) {
    if (r.appVersion) L.latestApp = r.appVersion;
    if (r.shopId) await kvSet('shopId', r.shopId);
    if (r.plans) await kvSet('serverInfo', { plans: r.plans, support: r.support, broadcast: r.broadcast, payments: r.payments, yearlyMonthsCharged: r.yearlyMonthsCharged });
    if (r.shop) await kvSet('shopInfo', r.shop);
    if (r.deviceKey) await kvSet('deviceKey', r.deviceKey); // secret that lets this till sync
    if (r.serverTime) {
      // Trust the server's clock: reset the anti-tamper marker when the phone's time is right.
      if (Math.abs(Date.now() - r.serverTime) < 3600 * 1000) await kvSet('clockMax', Date.now());
      else if (r.token) { await kvSet('lockReason', 'clock'); await kvSet('license', r.token); L.lastCheckin = Date.now(); await evaluate(); onChange(L, true); return r; }
    }
    if (r.token) {
      await kvSet('license', r.token);
      await kvSet('lockReason', null);
      await kvSet('lockMessage', null);
    } else if (r.lock) {
      // Kill switch / expiry from the server: lock now, keep the data safe on the device.
      await kvSet('license', null);
      await kvSet('lockReason', r.reason || 'suspended');
      await kvSet('lockMessage', r.message || '');
    }
    L.lastCheckin = Date.now();
    await evaluate();
    onChange(L, true);
    return r;
  }

  async function checkin(usage) {
    if (!L.shopId) return;
    try {
      const r = await api('/api/checkin', { shopId: L.shopId, deviceId: L.deviceId, appVersion: APP_VERSION, usage: usage ? await usage() : undefined });
      L.online = true;
      await adopt(r);
    } catch {
      L.online = false; // offline: keep working on the stored license until it expires
      await evaluate();
    }
  }

  return {
    state: L,
    evaluate,
    async start(usage) {
      await evaluate();
      await checkin(usage);
      clearInterval(timer);
      timer = setInterval(() => checkin(usage), CHECKIN_EVERY);
      window.addEventListener('online', () => checkin(usage));
      window.addEventListener('offline', () => { L.online = false; onChange(L, true); });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) checkin(usage); });
    },
    checkin,
    async register(details) {
      return adopt(await api('/api/register', { ...details, deviceId: await deviceId(), ua: navigator.userAgent, appVersion: APP_VERSION }));
    },
    async link(code, deviceName) {
      const r = await api('/api/link-device', { code, deviceId: await deviceId(), deviceName, ua: navigator.userAgent, appVersion: APP_VERSION });
      return adopt(r);
    },
    async pinReset(code) { return api('/api/pin-reset', { shopId: L.shopId, deviceId: L.deviceId, deviceKey: await kvGet('deviceKey'), code }); },
    async linkCode() { return api('/api/link-code', { shopId: L.shopId, deviceId: L.deviceId, deviceKey: await kvGet('deviceKey') }); },
    async redeem(code) { return adopt(await api('/api/redeem', { shopId: L.shopId, deviceId: L.deviceId, code })); },
    async pay(opts) { return api('/api/pay', { shopId: L.shopId, deviceId: L.deviceId, ...opts }); },
    async payStatus(paymentId) {
      const r = await api('/api/pay/status', { shopId: L.shopId, deviceId: L.deviceId, paymentId });
      if (r.token) await adopt(r);
      return r;
    },
    async info() {
      const r = await fetch('/api/info').then((x) => x.json());
      await kvSet('serverInfo', r);
      L.info = r;
      return r;
    },
    // Paste a license sent by support (works with no internet)
    async applyOfflineLicense(text) {
      const c = await verifyToken(text);
      const did = await deviceId();
      if (!c) throw new Error('That license is not valid. Check you copied all of it.');
      if (c.did !== did) throw new Error(`That license is for device ${c.did}, but this device is ${did}.`);
      if (c.exp < Date.now()) throw new Error('That license has already expired.');
      await kvSet('shopId', c.sid);
      await kvSet('license', c.token);
      await kvSet('lockReason', null);
      await kvSet('shopInfo', { id: c.sid, name: c.biz, plan: c.plan, isTrial: c.trial, paidUntil: c.pu });
      return evaluate();
    },
  };
}
