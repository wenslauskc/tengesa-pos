// Run: cd server && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPaynow } from '../lib/paynow.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tengesa-test-'));
let proc, adminToken;

let phoneN = 0;
const phone = () => '07' + String(71000000 + ++phoneN); // each test shop its own number (one free trial per number)
const post = async (p, body, token) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const claims = (tok) => JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString());

before(async () => {
  proc = spawn(process.execPath, [path.join(dir, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: DATA, ADMIN_PASSWORD: 'pw', PAYNOW_INTEGRATION_ID: '', PAYNOW_INTEGRATION_KEY: '' }, stdio: 'pipe' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/info'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  adminToken = (await post('/api/admin/login', { password: 'pw' })).body.token;
});
after(() => { proc.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('license tokens verify with the published public key', async () => {
  const r = await post('/api/register', { businessName: 'Test Shop', phone: phone(), deviceId: 'DTEST1' });
  assert.equal(r.status, 200);
  const src = await (await fetch(BASE + '/js/pubkey.js')).text();
  const jwk = JSON.parse(src.match(/=\s*(\{.*\});/)[1]);
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const [body, sig] = r.body.token.split('.');
  assert.ok(crypto.verify('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const c = claims(r.body.token);
  assert.equal(c.did, 'DTEST1');
  assert.ok(c.trial);
  assert.ok(c.exp <= Date.now() + 7 * 86400000 + 5000, 'online token limited to offline allowance');
});

test('kill switch: suspended shop is locked at check-in, then restored', async () => {
  const reg = await post('/api/register', { businessName: 'Kill Me', phone: phone(), deviceId: 'DKILL' });
  const shopId = reg.body.shopId;
  await post('/api/admin/shop', { shopId, action: 'suspend', message: 'Pay up' }, adminToken);
  let c = await post('/api/checkin', { shopId, deviceId: 'DKILL' });
  assert.equal(c.body.ok, false);
  assert.equal(c.body.reason, 'suspended');
  assert.equal(c.body.message, 'Pay up');
  assert.equal(c.body.token, undefined);
  await post('/api/admin/shop', { shopId, action: 'unsuspend' }, adminToken);
  c = await post('/api/checkin', { shopId, deviceId: 'DKILL' });
  assert.equal(c.body.ok, true);
});

test('expired subscription locks; simulated payment unlocks', async () => {
  const reg = await post('/api/register', { businessName: 'Late Payer', phone: phone(), deviceId: 'DLATE' });
  const shopId = reg.body.shopId;
  await post('/api/admin/shop', { shopId, action: 'expireNow' }, adminToken);
  const c = await post('/api/checkin', { shopId, deviceId: 'DLATE' });
  assert.equal(c.body.reason, 'trial_ended');
  const bad = await post('/api/pay', { shopId, deviceId: 'DLATE', plan: 'starter', months: 1, method: 'ecocash', phone: '123' });
  assert.equal(bad.status, 400);
  const pay = await post('/api/pay', { shopId, deviceId: 'DLATE', plan: 'starter', months: 12, method: 'ecocash', phone: '0771111111' });
  assert.equal(pay.status, 200);
  await new Promise((r) => setTimeout(r, 6200));
  const st = await post('/api/pay/status', { shopId, deviceId: 'DLATE', paymentId: pay.body.paymentId });
  assert.equal(st.body.status, 'paid');
  assert.ok(st.body.token);
  assert.equal(st.body.shop.isTrial, false);
  assert.ok(st.body.shop.paidUntil > Date.now() + 360 * 86400000);
  const pays = await (await fetch(BASE + '/api/admin/payments', { headers: { Authorization: 'Bearer ' + adminToken } })).json();
  assert.equal(pays.find((p) => p.shopId === shopId).amount, 80, 'yearly = 10 months price');
});

test('vouchers work once only', async () => {
  const reg = await post('/api/register', { businessName: 'Voucher', phone: phone(), deviceId: 'DVOU' });
  const v = await post('/api/admin/vouchers', { plan: 'business', months: 3, count: 1 }, adminToken);
  const code = v.body.codes[0];
  const r1 = await post('/api/redeem', { shopId: reg.body.shopId, deviceId: 'DVOU', code: code.toLowerCase() });
  assert.equal(r1.body.ok, true);
  assert.equal(r1.body.shop.plan, 'business');
  const r2 = await post('/api/redeem', { shopId: reg.body.shopId, deviceId: 'DVOU', code });
  assert.equal(r2.status, 400);
});

test('device limit and device revoke', async () => {
  const reg = await post('/api/register', { businessName: 'Two Tills', phone: phone(), deviceId: 'DMAIN' });
  const shopId = reg.body.shopId;
  const lc = await post('/api/link-code', { shopId, deviceId: 'DMAIN', deviceKey: reg.body.deviceKey });
  const denied = await post('/api/link-device', { code: lc.body.code, deviceId: 'DSECOND' });
  assert.equal(denied.status, 400, 'starter plan allows 1 device');
  await post('/api/admin/shop', { shopId, action: 'plan', plan: 'business' }, adminToken);
  const lc2 = await post('/api/link-code', { shopId, deviceId: 'DMAIN', deviceKey: reg.body.deviceKey });
  const ok = await post('/api/link-device', { code: lc2.body.code, deviceId: 'DSECOND' });
  assert.equal(ok.body.ok, true);
  await post('/api/admin/shop', { shopId, action: 'revokeDevice', deviceId: 'DSECOND' }, adminToken);
  const c = await post('/api/checkin', { shopId, deviceId: 'DSECOND' });
  assert.equal(c.body.reason, 'device_revoked');
  const main = await post('/api/checkin', { shopId, deviceId: 'DMAIN' });
  assert.equal(main.body.ok, true, 'other devices keep working');
});

test('admin API needs login', async () => {
  const r = await fetch(BASE + '/api/admin/shops');
  assert.equal(r.status, 401);
  const w = await post('/api/admin/login', { password: 'wrong' });
  assert.equal(w.status, 401);
});

test('offline license covers whole paid period', async () => {
  const reg = await post('/api/register', { businessName: 'Rural', phone: phone(), deviceId: 'DRURAL' });
  await post('/api/admin/shop', { shopId: reg.body.shopId, action: 'extend', months: 6 }, adminToken);
  const r = await post('/api/admin/shop', { shopId: reg.body.shopId, action: 'offlineLicense', deviceId: 'DRURAL' }, adminToken);
  const c = claims(r.body.license.split('~').pop());
  assert.ok(c.exp > Date.now() + 150 * 86400000);
});

test('paynow hash signs and verifies like Paynow', () => {
  const pn = createPaynow({ integrationId: '1201', integrationKey: '3e9fed89-60e1-4ce5-ab6e-6b1eb2d4f977' });
  const values = ['Ok', 'https://www.paynow.co.zw/x', '42'];
  const hash = crypto.createHash('sha512').update(values.join('') + '3e9fed89-60e1-4ce5-ab6e-6b1eb2d4f977').digest('hex').toUpperCase();
  const text = `status=Ok&pollurl=${encodeURIComponent(values[1])}&amount=42&hash=${hash}`;
  const r = pn.parseResult(text);
  assert.equal(r.valid, true);
  const tampered = pn.parseResult(text.replace('amount=42', 'amount=1'));
  assert.equal(tampered.valid, false);
});

test('till sync: needs device key, newest edit wins, ledger entries are add-only, start fresh resets', async () => {
  const reg = await post('/api/register', { businessName: 'Sync Shop', phone: phone(), deviceId: 'DSYNC1' });
  const { shopId, deviceKey } = reg.body;
  assert.ok(deviceKey, 'register hands out a device key');
  const A = (changes, cursor = 0) => post('/api/sync', { shopId, deviceId: 'DSYNC1', deviceKey, cursor, changes });
  assert.equal((await post('/api/sync', { shopId, deviceId: 'DSYNC1', deviceKey: 'wrong', cursor: 0, changes: [] })).status, 401);
  await A([{ s: 'products', id: 'p1', u: 100, d: 0, v: { id: 'p1', name: 'Bread', price: 100, _u: 100 } },
    { s: 'stockMoves', id: 'm1', u: 100, d: 0, v: { id: 'm1', productId: 'p1', qty: 10 } }]);
  await A([{ s: 'products', id: 'p1', u: 50, d: 0, v: { id: 'p1', name: 'Old', price: 90, _u: 50 } }, // older edit loses
    { s: 'stockMoves', id: 'm1', u: 200, d: 0, v: { id: 'm1', productId: 'p1', qty: 999 } }]); // ledger can't be rewritten
  const r = await A([]);
  const byId = Object.fromEntries(r.body.changes.map((c) => [c.id, c.v]));
  assert.equal(byId.p1.name, 'Bread');
  assert.equal(byId.m1.qty, 10);
  assert.equal((await A([], r.body.cursor)).body.changes.length, 0, 'cursor skips what we already have');
  const reset = await post('/api/sync/reset', { shopId, deviceId: 'DSYNC1', deviceKey });
  assert.equal(reset.status, 200);
  const after = await A([]);
  assert.equal(after.body.epoch, reset.body.epoch);
  assert.equal(after.body.changes.length, 0);
});

test('security: link codes need the till key, no repeat free trials, headers', async () => {
  const reg = await post('/api/register', { businessName: 'Safe Shop', phone: '0775550001', deviceId: 'DSAFE' });
  const { shopId, deviceKey } = reg.body;
  // the shop and till IDs alone (printed on offline licences) must not be enough to join the shop
  assert.equal((await post('/api/link-code', { shopId, deviceId: 'DSAFE' })).status, 401);
  assert.equal((await post('/api/link-code', { shopId, deviceId: 'DSAFE', deviceKey: 'guess' })).status, 401);
  assert.equal((await post('/api/link-code', { shopId, deviceId: 'DSAFE', deviceKey })).status, 200);
  // same phone number again: a shop, but no second free trial
  const again = await post('/api/register', { businessName: 'Safe Shop 2', phone: '+263 77 555 0001', deviceId: 'DSAFE2' });
  assert.equal(again.status, 200);
  assert.ok(again.body.shop.paidUntil <= Date.now() + 60000, 'no free trial the second time');
  // a switched-off till cannot escape by signing up again
  await post('/api/admin/shop', { shopId, action: 'suspend', message: 'pay' }, adminToken);
  assert.equal((await post('/api/register', { businessName: 'Escape', phone: '0775550999', deviceId: 'DSAFE' })).status, 403);
  // pages carry the anti-injection and anti-framing headers
  const r = await fetch(BASE + '/');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
});

test('owner PIN reset code: one shop, one use, needs the till key, limited tries', async () => {
  // the suite has made many shops by now; a different (proxy-given) address keeps clear of the sign-up limit
  const reg = { body: await fetch(BASE + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' }, body: JSON.stringify({ businessName: 'Pin Shop', phone: '0775550777', deviceId: 'DPIN' }) }).then((r) => r.json()) };
  assert.ok(reg.body.shopId, 'shop made');
  const { shopId, deviceKey } = reg.body;
  const ids = { shopId, deviceId: 'DPIN', deviceKey };
  assert.equal((await post('/api/pin-reset', { ...ids, code: 'AAAA-BBBB' })).status, 400, 'no code waiting');
  const made = await post('/api/admin/shop', { shopId, action: 'pinResetCode' }, adminToken);
  assert.match(made.body.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal((await post('/api/pin-reset', { shopId, deviceId: 'DPIN', code: made.body.code })).status, 401, 'needs the till key');
  assert.equal((await post('/api/pin-reset', { ...ids, code: 'WRONG-CODE' })).status, 400);
  const ok = await post('/api/pin-reset', { ...ids, code: made.body.code.toLowerCase().replace('-', ' ') });
  assert.equal(ok.body.ok, true, 'works (any case, any spacing)');
  assert.equal((await post('/api/pin-reset', { ...ids, code: made.body.code })).status, 400, 'only once');
  // 5 wrong tries cancel a code
  const c2 = (await post('/api/admin/shop', { shopId, action: 'pinResetCode' }, adminToken)).body.code;
  const from = (ip, body) => fetch(BASE + '/api/pin-reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) }).then((r) => r.status);
  for (let i = 0; i < 5; i++) await from('10.8.8.8', { ...ids, code: 'ZZZZ-ZZZZ' });
  assert.equal(await from('10.7.7.7', { ...ids, code: c2 }), 400, 'cancelled after 5 wrong tries');
  // and one address can only try 10 times in 10 minutes
  const st = []; for (let i = 0; i < 7; i++) st.push(await from('10.8.8.8', { ...ids, code: 'ZZZZ-ZZZZ' }));
  assert.equal(st.at(-1), 429, 'rate limited');
  const shops = await fetch(BASE + '/api/admin/shops', { headers: { Authorization: 'Bearer ' + adminToken } }).then((r) => r.json());
  assert.equal(JSON.stringify(shops).includes('"hash"'), false, 'admin list never shows the code hash');
});
