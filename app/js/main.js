import * as db from './db.js';
import { S, loadAll, saveSettings, can, ROLES, curs, money, THEMES, applyTheme, isBackOffice, brandMark, shopLogo } from './state.js';
import { renderHome } from './home.js';
import { startIcons } from './icons.js';
import { nextCode } from './codes.js';
import { $, $$, esc, uid, toast, modal, startOfDay, DAY, whatsappLink, fmtDate } from './util.js';
import { createLicense, LOCK_TEXT } from './license.js';
import { createSync } from './sync.js';
import { startUpdates, serverVersion } from './update.js';
import { BUSINESS_TYPES, DEFAULT_CURRENCIES } from './templates.js';
import { renderSell, sellKeyHandler } from './sell.js';
import { renderSales, renderExpenses, renderCashup } from './views.js';
import { renderQuotes } from './quotes.js';
import { renderProducts, renderStock } from './inventory.js';
import { renderCustomers } from './customers.js';
import { renderReports } from './reports.js';
import { renderVat } from './vat.js';
import { renderSettings, setLicense, setSync, editUser, hashPin, payFlow, voucherFlow, doBackup, subscriptionCard } from './settings.js';

const app = document.getElementById('app');
const NAV = [
  { id: 'home', label: 'Home', icon: '<i data-i="house"></i>', perm: 'reports', group: 'top', render: renderHome },
  { id: 'sell', label: 'Sell', icon: '<i data-i="shopping-cart"></i>', perm: 'sell', group: 'till', render: renderSell },
  { id: 'sales', label: 'Sales', icon: '<i data-i="receipt"></i>', perm: 'sell', group: 'till', render: renderSales },
  { id: 'quotes', label: 'Quotes', icon: '<i data-i="file-text"></i>', perm: 'sell', group: 'till', render: renderQuotes },
  { id: 'customers', label: 'Customers', icon: '<i data-i="users"></i>', perm: 'customers', group: 'till', render: renderCustomers },
  { id: 'cashup', label: 'Cash-up', icon: '<i data-i="hand-coins"></i>', perm: 'cashup', group: 'till', render: renderCashup },
  { id: 'products', label: 'Products', icon: '<i data-i="package"></i>', perm: 'products', group: 'office', render: renderProducts },
  { id: 'stock', label: 'Stock', icon: '<i data-i="warehouse"></i>', perm: 'stock', group: 'office', render: renderStock },
  { id: 'expenses', label: 'Expenses', icon: '<i data-i="wallet"></i>', perm: 'expenses', group: 'office', render: renderExpenses },
  { id: 'reports', label: 'Reports', icon: '<i data-i="chart-column"></i>', perm: 'reports', group: 'office', render: renderReports },
  { id: 'vat', label: 'VAT', icon: '<i data-i="file-text"></i>', perm: 'reports', group: 'hidden', render: renderVat },
  { id: 'settings', label: 'Settings', icon: '<i data-i="settings"></i>', perm: 'settings', group: 'office', render: renderSettings },
];
const GROUP_TITLE = { till: 'Till', office: 'Back office' };

const lic = createLicense({ onChange: () => { route(); if (lic.state.status === 'ok') sync.syncNow(); serverVersion(lic.state.latestApp); } });
setLicense(lic);
const sync = createSync({
  getIds: async () => (lic.state.status === 'ok' ? { shopId: lic.state.shopId, deviceId: lic.state.deviceId, deviceKey: await db.kvGet('deviceKey') } : null),
  onApplied: async ({ wiped }) => {
    await loadAll();
    if (S.user) S.user = S.users.find((u) => u.id === S.user.id && u.active !== false) || null;
    if (wiped) toast('The owner started fresh: this till was cleared.');
    if (!routeKey.startsWith('app') || !S.user) return route();
    refreshView();
  },
  onStatus: () => syncBadge(),
  onLocked: () => lic.checkin(usage),
});
setSync(sync);

// Show new data from other tills, without disturbing someone who is typing or in a dialog.
function refreshView() {
  // Wait while a window is open or the user is typing; an empty focused box (the sell search) is fine.
  const a = document.activeElement;
  const typing = a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && (a.tagName === 'SELECT' || a.value !== '');
  if (document.querySelector('.modal-wrap') || typing) { clearTimeout(refreshView.t); refreshView.t = setTimeout(refreshView, 3000); return; }
  if (!routeKey.startsWith('app')) return;
  const focusId = a && a.id;
  navigate(S.view, true);
  if (focusId) { const el = document.getElementById(focusId); if (el && el.tagName === 'INPUT') el.focus(); }
}

function syncBadge() {
  const el = document.getElementById('sync');
  if (!el) return;
  const st = sync.state;
  const online = navigator.onLine;
  if (!online) { el.textContent = st.pending ? `${st.pending} waiting` : ''; el.className = 'sync-badge wait'; el.title = 'Offline: changes are saved and will sync when internet returns'; return; }
  if (st.error) { el.textContent = 'Sync problem'; el.className = 'sync-badge bad'; el.title = st.error; return; }
  if (st.pending) { el.textContent = `Syncing ${st.pending}…`; el.className = 'sync-badge wait'; el.title = 'Sending changes to your other tills'; return; }
  el.innerHTML = st.lastSync ? '<i data-i="cloud"></i>Synced' : ''; el.className = 'sync-badge ok';
  el.title = st.lastSync ? `All tills up to date (last sync ${new Date(st.lastSync).toLocaleTimeString()})` : '';
}
let routeKey = '';

async function usage() {
  const t = startOfDay();
  const [today, month] = await Promise.all([db.range('sales', 'ts', t, Date.now()), db.range('sales', 'ts', Date.now() - 30 * DAY, Date.now())]);
  return { products: S.products.length, salesToday: today.length, sales30: month.length };
}

function route(force = false) {
  const L = lic.state;
  let screen;
  if (L.reason === 'unregistered') screen = 'setup';
  else if (L.status === 'locked') screen = 'lock:' + L.reason;
  else if (!S.users.length) screen = 'owner';
  else if (!S.user) screen = 'login';
  else screen = 'app:' + S.user.id;
  if (screen === routeKey && !force) { if (screen.startsWith('app')) updateTopbar(); return; }
  routeKey = screen;
  document.querySelectorAll('.modal-wrap').forEach((m) => m.remove());
  if (screen === 'setup') renderSetup();
  else if (screen.startsWith('lock')) renderLock();
  else if (screen === 'owner') renderFirstOwner();
  else if (screen === 'login') renderLogin();
  else renderShell();
}

// ------------------------------------------------------------------ SETUP WIZARD
function renderSetup() {
  const st = { step: 1, type: 'tuckshop', zig: 26.8, zar: false, samples: true, theme: 'calm' };
  const draw = () => {
    let body = '';
    if (st.step === 1) {
      body = `<div class="hero-logo">T</div>
        <h1>Tengesa POS</h1>
        <p class="lead">The simple till for every business. Works offline.</p>
        <ul class="ticks"><li>USD, ZiG & Rand, EcoCash, swipe — all in one sale</li><li>Works offline on your phone, tablet or laptop</li><li>Receipts on WhatsApp or a thermal printer</li><li>Know your profit every day</li></ul>
        <button class="btn primary big block" data-go="2">Start free trial <i data-i="arrow-right"></i></button>
        <div class="or">already registered?</div>
        <div class="btn-row center"><button class="btn" id="w-link">Link to my shop</button><button class="btn" id="w-offline">Paste license from support</button></div>
        <p class="muted small center">This device: <b>${esc(lic.state.deviceId || '')}</b></p>`;
    } else if (st.step === 2) {
      body = `<h2>What kind of business?</h2>
        <div class="type-grid">${Object.entries(BUSINESS_TYPES).map(([k, v]) => `<button class="type ${k === st.type ? 'on' : ''}" data-type="${k}"><span>${v.icon}</span>${esc(v.label)}</button>`).join('')}</div>
        <div class="btn-row"><button class="btn" data-go="1"><i data-i="arrow-left"></i>Back</button><span class="spacer"></span><button class="btn primary big" data-go="3">Next <i data-i="arrow-right"></i></button></div>`;
    } else if (st.step === 3) {
      body = `<h2>Your business</h2>
        <form class="form" id="w-biz">
          <label>Business name *<input class="input big" name="bizName" required value="${esc(st.bizName || '')}" placeholder="e.g. Mai Tendai General Dealer" autofocus></label>
          <label>Your name *<input class="input" name="ownerName" required value="${esc(st.ownerName || '')}"></label>
          <label>Phone (WhatsApp) *<input class="input" name="phone" type="tel" required value="${esc(st.phone || '')}" placeholder="0771234567"></label>
          <div class="row"><label class="grow">Town / City<input class="input" name="city" value="${esc(st.city || '')}" placeholder="e.g. Gweru"></label>
          <label class="grow">Email (optional)<input class="input" name="email" type="email" value="${esc(st.email || '')}"></label></div>
        </form>
        <div class="btn-row"><button class="btn" data-go="2"><i data-i="arrow-left"></i>Back</button><span class="spacer"></span><button class="btn primary big" id="w-next3">Next <i data-i="arrow-right"></i></button></div>`;
    } else if (st.step === 4) {
      body = `<h2>Money & colours</h2>
        <form class="form" id="w-money">
          <label>ZiG rate (1 USD = ? ZiG)<input class="input big" name="zig" type="number" step="any" value="${st.zig}"></label>
          <label class="check"><input type="checkbox" name="zar" ${st.zar ? 'checked' : ''}> Also accept South African Rand</label>
          <div class="field-label">Choose your colours</div>
          <div class="swatches">${Object.entries(THEMES).map(([k, t]) => `<button type="button" class="swatch ${k === st.theme ? 'on' : ''}" data-theme-pick="${k}" title="${t.label}" style="background:linear-gradient(135deg, ${t.side} 50%, ${t.brand} 50%);${k === 'calm' ? 'outline:1px solid #d4d4d8;outline-offset:-1px' : ''}"></button>`).join('')}</div>
          <label class="check"><input type="checkbox" name="samples" ${st.samples ? 'checked' : ''}> Add example products</label>
        </form>
        <div class="btn-row"><button class="btn" data-go="3"><i data-i="arrow-left"></i>Back</button><span class="spacer"></span><button class="btn primary big" id="w-next4">Next <i data-i="arrow-right"></i></button></div>`;
    } else if (st.step === 5) {
      body = `<h2>Create your owner PIN</h2>
        <form class="form" id="w-pin">
          <label>PIN (4–6 numbers)<input class="input big pin-input" name="pin" type="password" inputmode="numeric" maxlength="6" required autofocus></label>
          <label>Repeat PIN<input class="input big pin-input" name="pin2" type="password" inputmode="numeric" maxlength="6" required></label>
          <p class="muted small">14-day free trial. Needs internet once.</p>
          <div id="w-err"></div>
        </form>
        <div class="btn-row"><button class="btn" data-go="4"><i data-i="arrow-left"></i>Back</button><span class="spacer"></span><button class="btn primary big" id="w-finish">Start my free trial <i data-i="check"></i></button></div>`;
    }
    app.innerHTML = `<div class="setup"><div class="setup-card">${st.step > 1 ? `<div class="steps">${[2, 3, 4, 5].map((n) => `<i class="${n <= st.step ? 'on' : ''}"></i>`).join('')}</div>` : ''}${body}</div></div>`;
    $$('[data-go]', app).forEach((b) => b.onclick = () => { st.step = Number(b.dataset.go); draw(); });
    $$('[data-type]', app).forEach((b) => b.onclick = () => { st.type = b.dataset.type; draw(); });
    $$('[data-theme-pick]', app).forEach((b) => b.onclick = () => {
      const f = $('#w-money', app);
      Object.assign(st, { zig: Number(f.zig.value) || st.zig, zar: f.zar.checked, samples: f.samples.checked, theme: b.dataset.themePick });
      applyTheme(st.theme); draw();
    });
    const link = $('#w-link', app);
    if (link) link.onclick = linkFlow;
    const off = $('#w-offline', app);
    if (off) off.onclick = offlineLicenseFlow;
    const n3 = $('#w-next3', app);
    if (n3) n3.onclick = () => {
      const f = $('#w-biz', app);
      if (!f.reportValidity()) return;
      Object.assign(st, { bizName: f.bizName.value.trim(), ownerName: f.ownerName.value.trim(), phone: f.phone.value.trim(), city: f.city.value.trim(), email: f.email.value.trim() });
      st.step = 4; draw();
    };
    const n4 = $('#w-next4', app);
    if (n4) n4.onclick = () => {
      const f = $('#w-money', app);
      Object.assign(st, { zig: Number(f.zig.value) || 26.8, zar: f.zar.checked, samples: f.samples.checked });
      st.step = 5; draw();
    };
    const fin = $('#w-finish', app);
    if (fin) fin.onclick = async () => {
      const f = $('#w-pin', app);
      const pin = f.pin.value.trim();
      if (!/^\d{4,6}$/.test(pin)) return toast('PIN must be 4 to 6 numbers', 'err');
      if (pin !== f.pin2.value.trim()) return toast('The two PINs do not match', 'err');
      fin.disabled = true; fin.textContent = 'Setting up…';
      try {
        await lic.register({ businessName: st.bizName, ownerName: st.ownerName, phone: st.phone, city: st.city, email: st.email, businessType: st.type, deviceName: 'Main till' });
      } catch (e) {
        fin.disabled = false; fin.innerHTML = 'Start my free trial <i data-i="check"></i>';
        $('#w-err', app).innerHTML = `<div class="warn-box">${navigator.onLine ? esc(e.message) : 'No internet. Connect to WiFi or mobile data once to start your trial, then you can work offline.'}</div>`;
        return;
      }
      await finishLocalSetup(st, pin);
    };
  };
  draw();
}

async function finishLocalSetup(st, pin) {
  const currencies = DEFAULT_CURRENCIES.map((c) => ({ ...c }));
  currencies[1].rate = st.zig;
  currencies[2].on = st.zar;
  await saveSettings({ bizName: st.bizName, bizType: st.type, phone: st.phone, city: st.city, currencies, theme: st.theme });
  const salt = uid();
  const owner = { id: uid('u'), name: st.ownerName || 'Owner', role: 'owner', salt, pinHash: await hashPin(pin, salt), active: true, createdAt: Date.now() };
  await db.put('users', owner);
  if (st.samples) {
    const items = BUSINESS_TYPES[st.type].items;
    const taken = new Set();
    await db.tx(['products'], (w) => {
      for (const [name, category, price, cost, unit, stock] of [...items].sort((x, y) => x[1].localeCompare(y[1]))) {
        const code = nextCode(category, taken);
        taken.add(code);
        w.put('products', { id: uid('p'), name, category, code, price: Math.round(price * 100), cost: Math.round(cost * 100), unit, trackStock: stock !== null, stock: stock ?? 0, lowStock: null, barcode: '', active: true, createdAt: Date.now() });
      }
    });
  }
  await loadAll();
  S.user = owner;
  toast(`Welcome, ${owner.name}! Your free trial has started.`);
  route(true);
}

async function linkFlow() {
  const m = modal(`<div class="modal-head"><h3>Link this device to your shop</h3></div>
    <form class="modal-body form">
      <p class="muted">On your main device go to <b>Settings → Subscription → Get link code</b>.</p>
      <label>6-digit code<input class="input big" name="code" inputmode="numeric" maxlength="6" required autofocus></label>
      <label>Name for this device<input class="input" name="dn" value="Till 2"></label>
    </form>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Link</button></div>`);
  const f = $('form', m.el);
  const go = async (e) => {
    e && e.preventDefault();
    try {
      await lic.link(f.code.value.trim(), f.dn.value.trim());
      m.close();
      const wait = modal('<div class="modal-body center"><div class="info-box"><div class="spinner"></div> Downloading your shop’s products, customers and staff…</div></div>', { dismissable: false });
      await sync.syncNow();
      wait.close();
      await loadAll();
      if (lic.state.shop?.name && S.settings.bizName === 'My Shop') await saveSettings({ bizName: lic.state.shop.name });
      route(true);
    } catch (err) { toast(navigator.onLine ? err.message : 'You need internet to link', 'err'); }
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
}

async function offlineLicenseFlow() {
  const m = modal(`<div class="modal-head"><h3>Paste license</h3></div>
    <div class="modal-body form">
      <p>No internet? Send this Device ID to support for a licence.</p>
      <div class="big-code center">${esc(lic.state.deviceId)}</div>
      ${lic.state.info?.support?.phone ? `<a class="btn wa block" target="_blank" href="${whatsappLink(lic.state.info.support.phone, `Hi, I need an offline license for Tengesa POS. Device ID: ${lic.state.deviceId}`)}">Send Device ID on WhatsApp</a>` : ''}
      <label>License<textarea class="input" rows="4" name="lic" placeholder="Paste the license text here"></textarea></label>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Activate</button></div>`);
  $('[data-ok]', m.el).onclick = async () => {
    try {
      await lic.applyOfflineLicense($('[name=lic]', m.el).value);
      if (lic.state.shop?.name && S.settings.bizName === 'My Shop') await saveSettings({ bizName: lic.state.shop.name });
      m.close();
      toast('License activated');
      route(true);
    } catch (e) { toast(e.message, 'err'); }
  };
}

function renderFirstOwner() {
  app.innerHTML = `<div class="setup"><div class="setup-card">${brandMark('hero-logo')}<h2>${esc(S.settings.bizName)}</h2>
    <p class="lead">Create the owner PIN.</p>
    <button class="btn primary big block" id="fo">Create owner PIN</button></div></div>`;
  $('#fo', app).onclick = () => editUser(null, async (u) => { await loadAll(); S.user = S.users.find((x) => x.id === u.id); route(true); }, { forceOwner: true });
}

// ------------------------------------------------------------------ LOCK SCREEN (kill switch / unpaid)
function renderLock() {
  const L = lic.state;
  const r = L.reason;
  const canPay = ['trial_ended', 'expired', 'checkin_needed', 'bad_license'].includes(r);
  const sup = L.info?.support || {};
  const title = { trial_ended: 'Free trial ended', expired: 'Subscription expired', suspended: 'Account suspended', device_revoked: 'Device removed', clock: 'Check date & time', checkin_needed: 'Connect to the internet' }[r] || 'Till locked';
  app.innerHTML = `<div class="setup lock"><div class="setup-card">
    <div class="hero-logo lockicon"><i data-i="lock"></i></div>
    <h2>${esc(title)}</h2>
    <p class="lead">${esc(L.message || LOCK_TEXT[r] || 'This till is locked.')}</p>
    <p class="muted small">Your data is safe.</p>
    ${canPay ? `<button class="btn primary big block" id="l-pay"><i data-i="credit-card"></i>Pay with EcoCash / OneMoney / Card</button>
      <div class="btn-row center"><button class="btn" id="l-voucher"><i data-i="ticket"></i>Voucher code</button><button class="btn" id="l-lic">Paste license</button></div>` : ''}
    <div class="btn-row center"><button class="btn" id="l-retry"><i data-i="refresh-cw"></i>Check again</button><button class="btn" id="l-backup"><i data-i="download"></i>Download my data</button></div>
    ${sup.phone ? `<a class="btn wa block" target="_blank" href="${whatsappLink(sup.phone, `Hi, my Tengesa POS is locked (${r}). Shop ID ${L.shopId}, device ${L.deviceId}.`)}">WhatsApp ${esc(sup.name || 'support')} · ${esc(sup.phone)}</a>` : ''}
    <p class="muted small center">Shop ID ${esc(L.shopId || '—')} · Device ${esc(L.deviceId || '—')} · <b class="dot ${navigator.onLine ? 'on' : 'off'}"></b>${navigator.onLine ? 'online' : 'offline'}</p>
  </div></div>`;
  const pay = $('#l-pay', app);
  if (pay) pay.onclick = () => payFlow(() => lic.checkin(usage));
  const v = $('#l-voucher', app);
  if (v) v.onclick = () => voucherFlow();
  const pl = $('#l-lic', app);
  if (pl) pl.onclick = offlineLicenseFlow;
  $('#l-retry', app).onclick = async () => {
    await lic.checkin(usage);
    if (lic.state.status === 'locked') toast(navigator.onLine ? 'Still locked: ' + (LOCK_TEXT[lic.state.reason] || lic.state.reason) : 'No internet connection', 'err');
  };
  $('#l-backup', app).onclick = async () => { await loadAll(); doBackup(); };
}

// ------------------------------------------------------------------ LOGIN
let pinFails = 0, pinBlockedUntil = 0;
let clockTimer;
function renderLogin(selectedId) {
  const users = S.users.filter((u) => u.active !== false);
  const sel = users.find((u) => u.id === selectedId) || (users.length === 1 ? users[0] : null);
  let pin = '';
  app.innerHTML = `<div class="setup login"><div class="setup-card">
    ${brandMark('hero-logo')}<h2>${esc(S.settings.bizName)}</h2>
    <div class="login-clock" id="l-clock"></div>
    ${!sel ? `<p class="muted center">Who is working?</p><div class="user-grid">${users.map((u) => `<button class="user-tile" data-u="${u.id}"><span class="avatar big role-${u.role}">${esc(u.name[0] || '?')}</span>${esc(u.name)}<small>${ROLES[u.role]}</small></button>`).join('')}</div>`
    : `<div class="who"><span class="avatar big role-${sel.role}">${esc(sel.name[0])}</span><span class="who-name"><b>${esc(sel.name)}</b><small class="muted">${ROLES[sel.role]} · ${isBackOffice(sel) ? 'Back office' : 'Till'}</small></span>${users.length > 1 ? '<button class="btn ghost small" id="l-switch">Change</button>' : ''}</div>
       <div class="pin-dots" id="dots">${'<i></i>'.repeat(4)}</div>
       <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'C', 0, '⌫'].map((k) => `<button data-k="${k}" ${k === '⌫' ? 'aria-label="Delete"' : ''}>${k === '⌫' ? '<i data-i="delete"></i>' : k === 'C' ? 'Clear' : k}</button>`).join('')}</div>
       <button class="btn primary big block" id="l-ok">Open till</button>
       <button class="btn ghost block forgot" id="l-forgot"><i data-i="key-round"></i>Forgot PIN?</button>`}
  </div></div>`;
  const clock = () => { const c = $('#l-clock', app); if (!c) return clearInterval(clockTimer); c.textContent = new Date().toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  clearInterval(clockTimer); clockTimer = setInterval(clock, 15000); clock();
  $$('[data-u]', app).forEach((b) => b.onclick = () => renderLogin(b.dataset.u));
  if (!sel) return;
  const sw = $('#l-switch', app);
  if (sw) sw.onclick = () => renderLogin('none');
  const dots = () => { $('#dots', app).innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join(''); };
  const tryPin = async () => {
    if (Date.now() < pinBlockedUntil) return toast(`Too many wrong PINs. Wait ${Math.ceil((pinBlockedUntil - Date.now()) / 1000)}s`, 'err');
    if ((await hashPin(pin, sel.salt)) === sel.pinHash) {
      pinFails = 0;
      S.user = sel;
      route();
    } else {
      pinFails++;
      if (pinFails >= 5) { pinBlockedUntil = Date.now() + 30000; pinFails = 0; }
      pin = ''; dots();
      $('#dots', app).classList.add('shake');
      setTimeout(() => $('#dots', app)?.classList.remove('shake'), 400);
      toast('Wrong PIN', 'err');
    }
  };
  const press = (k) => {
    if (k === 'C') pin = '';
    else if (k === '⌫') pin = pin.slice(0, -1);
    else if (pin.length < 6) pin += k;
    dots();
  };
  $$('[data-k]', app).forEach((b) => b.onclick = () => press(b.dataset.k));
  $('#l-ok', app).onclick = tryPin;
  $('#l-forgot', app).onclick = () => forgotPin(sel);
  document.onkeydown = (e) => {
    if (!app.querySelector('.pinpad') || document.querySelector('.modal-wrap')) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') tryPin();
  };
}

// ------------------------------------------------------------------ FORGOT PIN
// Staff: the owner (or a manager, for cashiers) types their own PIN here to approve a new one.
// Owner: a one-time code from support (made in the admin page), or another owner's PIN.
function forgotPin(u) {
  const active = S.users.filter((x) => x.active !== false && x.id !== u.id);
  const approvers = active.filter((x) => x.role === 'owner' || (x.role === 'manager' && u.role === 'cashier'));
  const sup = lic.state.info?.support || {};
  const isOwner = u.role === 'owner';
  const m = modal(`<div class="modal-head"><h3><i data-i="key-round"></i>Forgot your PIN, ${esc(u.name)}?</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body form">
      ${approvers.length ? `<div class="fp-box">
        <b>${isOwner ? 'Another owner is here' : 'Ask the owner' + (u.role === 'cashier' ? ' or a manager' : '')}</b>
        <p class="muted small">They enter their own PIN.</p>
        <div class="row"><label class="grow">Who is approving?<select class="input" id="fp-who">${approvers.map((a) => `<option value="${a.id}">${esc(a.name)} (${ROLES[a.role]})</option>`).join('')}</select></label>
        <label class="grow">Their PIN<input class="input big pin-input" id="fp-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label></div>
        <button class="btn primary block" id="fp-approve">Continue</button></div>` : ''}
      ${isOwner ? `<div class="fp-box">
        <b>I have a code from support</b>
        <p class="muted small">Ask support for a code. Valid once, for 24 hours.</p>
        ${sup.phone ? `<a class="btn wa block" target="_blank" href="${whatsappLink(sup.phone, `Hi, I forgot my owner PIN for Tengesa POS. Shop: ${S.settings.bizName} (${lic.state.shopId || ''}). Please send me a PIN reset code.`)}"><i data-i="message-circle"></i>Ask for a code on WhatsApp</a>` : ''}
        <div class="row"><label class="grow">Reset code<input class="input big mono" id="fp-code" placeholder="ABCD-2345" maxlength="12" autocomplete="off"></label></div>
        <button class="btn primary block" id="fp-usecode">Use code</button></div>` : ''}
      ${!approvers.length && !isOwner ? '<p>Ask the owner to log in and set a new PIN for you under <b>Settings → Staff & PINs</b>.</p>' : ''}
    </div>`);
  const next = () => { m.close(); newPin(u); };
  const ap = $('#fp-approve', m.el);
  if (ap) ap.onclick = async () => {
    if (Date.now() < pinBlockedUntil) return toast(`Too many wrong PINs. Wait ${Math.ceil((pinBlockedUntil - Date.now()) / 1000)}s`, 'err');
    const a = approvers.find((x) => x.id === $('#fp-who', m.el).value);
    if (a && (await hashPin($('#fp-pin', m.el).value.trim(), a.salt)) === a.pinHash) { pinFails = 0; next(); return; }
    pinFails++; if (pinFails >= 5) { pinBlockedUntil = Date.now() + 30000; pinFails = 0; }
    $('#fp-pin', m.el).value = ''; toast('Wrong PIN', 'err');
  };
  const uc = $('#fp-usecode', m.el);
  if (uc) uc.onclick = async () => {
    const code = $('#fp-code', m.el).value.trim();
    if (!code) return toast('Type the code from support', 'err');
    if (!navigator.onLine) return toast('Connect to the internet to use a reset code', 'err');
    uc.disabled = true;
    try { await lic.pinReset(code); next(); } catch (e) { toast(e.message, 'err'); uc.disabled = false; }
  };
}

function newPin(u) {
  const m = modal(`<div class="modal-head"><h3>Choose a new PIN for ${esc(u.name)}</h3></div>
    <form class="modal-body form">
      <label>New PIN (4 to 6 numbers)<input class="input big pin-input" name="p1" type="password" inputmode="numeric" maxlength="6" autofocus autocomplete="off"></label>
      <label>Type it again<input class="input big pin-input" name="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>
    </form>
    <div class="modal-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save new PIN</button></div>`);
  const f = $('form', m.el);
  const go = async (e) => {
    e && e.preventDefault();
    const pin = f.p1.value.trim();
    if (!/^\d{4,6}$/.test(pin)) return toast('PIN must be 4 to 6 numbers', 'err');
    if (pin !== f.p2.value.trim()) return toast('The two PINs are different', 'err');
    const others = S.users.filter((x) => x.id !== u.id && x.active !== false);
    for (const x of others) if ((await hashPin(pin, x.salt)) === x.pinHash) return toast('Someone else uses that PIN. Choose a different one.', 'err');
    u.salt = uid();
    u.pinHash = await hashPin(pin, u.salt);
    await db.put('users', u); // shared with the shop's other tills by sync
    m.close();
    toast(`New PIN saved. Welcome back, ${u.name}!`);
    S.user = u;
    route();
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
}

// ------------------------------------------------------------------ APP SHELL
function navItems() { return NAV.filter((n) => can(n.perm)); }

function renderShell() {
  document.onkeydown = sellKeyHandler;
  const items = navItems();
  const office = isBackOffice();
  const shown = items.filter((n) => n.group !== 'hidden');
  const mobileMain = shown.slice(0, 4);
  const sideClosed = localStorage.getItem('tengesa-side') === 'closed';
  app.innerHTML = `<div class="shell${sideClosed ? ' side-closed' : ''}">
    <header class="top">
      <div class="brand"><button class="side-toggle" id="side-toggle" title="Show or hide the menu (Ctrl+B)" aria-label="Show or hide the menu"><i data-i="${sideClosed ? 'panel-left' : 'panel-left-close'}"></i></button>${brandMark()}<h1 class="page-title" id="page-title"></h1></div>
      <div class="top-right">
        <span id="sync" class="sync-badge"></span>
        <span id="net" class="net"></span>
        <button class="chip sub-chip" id="sub-chip"></button>
        <button class="user-btn" id="user-btn"><span class="avatar role-${S.user.role}">${esc(S.user.name[0])}</span><span class="hide-sm">${esc(S.user.name)}</span></button>
      </div>
    </header>
    <div id="banners"></div>
    <nav class="side">${sideBrand()}
      ${['top', 'till', 'office'].map((g) => { const its = items.filter((n) => n.group === g); return its.length ? `${office && GROUP_TITLE[g] ? `<div class="side-sec">${GROUP_TITLE[g]}</div>` : ''}${its.map((n) => `<a href="#${n.id}" data-nav="${n.id}"><span>${n.icon}</span>${n.label}</a>`).join('')}` : ''; }).join('')}
      <div class="side-foot"><button class="side-user" id="side-user"><span class="avatar role-${S.user.role}">${esc(S.user.name[0])}</span><span><b>${esc(S.user.name)}</b><small>${ROLES[S.user.role]}</small></span></button><button class="side-lock" id="side-lock" title="Lock till / switch user"><i data-i="lock"></i></button></div>
    </nav>
    <main id="main"></main>
    <nav class="bottom">${mobileMain.map((n) => `<a href="#${n.id}" data-nav="${n.id}"><span>${n.icon}</span>${n.label}</a>`).join('')}
      ${shown.length > 4 ? '<a href="#" id="more-btn"><span><i data-i="menu"></i></span>More</a>' : ''}</nav>
  </div>`;
  $('#user-btn', app).onclick = userMenu;
  $('#side-user', app).onclick = userMenu;
  $('#side-lock', app).onclick = lockTill;
  $('#side-toggle', app).onclick = toggleSide;
  $('#sub-chip', app).onclick = () => { if (S.user.role === 'owner') { location.hash = '#settings'; renderSettings($('#main'), 'subscription'); } };
  const more = $('#more-btn', app);
  if (more) more.onclick = (e) => {
    e.preventDefault();
    const m = modal(`<div class="modal-head"><h3>Menu</h3></div><div class="modal-body more-grid">${shown.slice(4).map((n) => `<a href="#${n.id}" class="more-item" data-close><span>${n.icon}</span>${n.label}</a>`).join('')}</div>`);
    $$('a', m.el).forEach((a) => a.addEventListener('click', () => m.close()));
  };
  const want = location.hash.slice(1);
  navigate(items.some((n) => n.id === want) ? want : office ? 'home' : 'sell');
  updateTopbar();
}

function navigate(id, keepScroll = false) {
  const item = navItems().find((n) => n.id === id) || navItems()[0];
  S.view = item.id;
  $$('[data-nav]', app).forEach((a) => a.classList.toggle('on', a.dataset.nav === (item.id === 'vat' ? 'reports' : item.id)));
  const main = $('#main', app);
  const pt = $('#page-title', app);
  if (pt) pt.textContent = item.id === 'home' ? S.settings.bizName : item.label;
  main.className = 'view-' + item.id + (keepScroll ? '' : ' enter');
  const y = main.scrollTop;
  item.render(main);
  main.scrollTop = keepScroll ? y : 0;
}
window.addEventListener('hashchange', () => { if (routeKey.startsWith('app')) navigate(location.hash.slice(1)); });
document.addEventListener('tengesa:shell', () => {
  if (!routeKey.startsWith('app')) return;
  const sb = $('.side-brand', app); if (sb) sb.outerHTML = sideBrand(); // name, motto or logo changed
  $$('.top .logo', app).forEach((el) => { el.outerHTML = brandMark(); });
});

// Top of the menu: the shop's logo in full (if they uploaded one), its name and motto.
function sideBrand() {
  const st = S.settings;
  const motto = st.motto ? `<small class="motto custom">${esc(st.motto)}</small>` : '<small class="motto">Tengesa POS</small>';
  const logo = shopLogo();
  if (logo) return `<div class="side-brand with-img"><span class="side-logoimg"><img src="${logo}" alt="${esc(st.bizName)}"></span><span class="side-name"><b class="biz">${esc(st.bizName)}</b>${motto}</span></div>`;
  return `<div class="side-brand">${brandMark()}<span class="side-name"><b class="biz">${esc(st.bizName)}</b>${motto}</span></div>`;
}

async function updateTopbar() {
  const L = lic.state;
  const net = $('#net', app);
  if (!net) return;
  const online = navigator.onLine && L.online !== false;
  net.className = 'net ' + (online ? 'on' : 'off');
  net.title = online ? 'Online' : 'Offline – still working';
  net.textContent = online ? '' : 'Offline';
  syncBadge();
  const c = L.claims;
  const daysLeft = c ? Math.ceil((c.pu - Date.now()) / DAY) : null;
  const chip = $('#sub-chip', app);
  chip.textContent = daysLeft == null ? '' : c.trial ? `Trial: ${Math.max(0, daysLeft)}d left` : daysLeft <= 7 ? `${Math.max(0, daysLeft)}d left` : '✓ Active';
  chip.className = 'chip sub-chip ' + (daysLeft != null && daysLeft <= 3 ? 'warn' : '');
  // banners
  const b = [];
  if (daysLeft != null && daysLeft <= 3) {
    b.push(`<div class="banner warn">${daysLeft > 0 ? `Your ${c.trial ? 'free trial' : 'subscription'} ends in ${daysLeft} day(s)` : `Your ${c.trial ? 'trial' : 'subscription'} has ended. The till will lock on ${fmtDate(c.exp)}`}. ${S.user.role === 'owner' ? '<button class="btn small primary" id="bn-pay">Pay now</button>' : 'Tell the owner.'}</div>`);
  }
  if (c && c.exp - Date.now() < 2 * DAY && c.pu > Date.now() + 2 * DAY && !online) {
    b.push('<div class="banner">Connect to the internet soon so the till can confirm your subscription.</div>');
  }
  if (L.info?.broadcast) b.push(`<div class="banner info"><i data-i="megaphone"></i>${esc(L.info.broadcast)}</div>`);
  if (S.user.role === 'owner') {
    const last = await db.kvGet('lastBackup');
    const firstSale = await db.kvGet('seq');
    if (firstSale > 20 && (!last || Date.now() - last > 7 * DAY)) b.push('<div class="banner"><i data-i="save"></i>You have not backed up your data this week. <button class="btn small" id="bn-backup">Back up now</button></div>');
  }
  const bn = $('#banners', app);
  bn.innerHTML = b.join('');
  const p = $('#bn-pay', bn);
  if (p) p.onclick = () => payFlow();
  const bk = $('#bn-backup', bn);
  if (bk) bk.onclick = async () => { await doBackup(); updateTopbar(); };
}

function userMenu() {
  const m = modal(`<div class="modal-head"><h3>${esc(S.user.name)} <span class="muted small">${ROLES[S.user.role]}</span></h3></div>
    <div class="modal-body list">
      <button class="list-row pick" data-a="lock"><i data-i="lock"></i>Lock till / switch user</button>
      <button class="list-row pick" data-a="pin"><i data-i="key-round"></i>Change my PIN</button>
      ${S.user.role === 'owner' ? '<button class="list-row pick" data-a="sub"><i data-i="credit-card"></i>Subscription</button>' : ''}
      <button class="list-row pick" data-a="install" ${window.__installPrompt ? '' : 'hidden'}><i data-i="smartphone"></i>Install app on this device</button>
      <button class="list-row pick" data-a="help"><i data-i="circle-help"></i>Help & shortcuts</button>
    </div>`);
  $$('[data-a]', m.el).forEach((b) => b.onclick = async () => {
    m.close();
    const a = b.dataset.a;
    if (a === 'lock') lockTill();
    if (a === 'pin') editUser(S.user, () => {});
    if (a === 'sub') { location.hash = '#settings'; renderSettings($('#main'), 'subscription'); }
    if (a === 'install' && window.__installPrompt) { window.__installPrompt.prompt(); window.__installPrompt = null; }
    if (a === 'help') help();
  });
}

function help() {
  modal(`<div class="modal-head"><h3>Quick help</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body help">
      <h4>Selling</h4><ul><li>Tap products or scan barcodes — a USB/Bluetooth scanner works anywhere on the Sell screen.</li>
      <li>Press <kbd>F2</kbd> to take payment. Tap a cart line to change quantity, price or discount.</li>
      <li>Type a product code and press Enter to add it. Type <kbd>3*BAK-001</kbd> to add three.</li>
      <li>See <i data-i="lock-keyhole"></i>? A manager or the owner approves that with their PIN.</li>
      <li>A customer can pay part in USD cash, part in ZiG and part EcoCash — add each payment in the payment screen.</li>
      <li>No coins for change? Tick “Keep change as store credit” and it is saved on the customer’s account.</li></ul>
      <h4>Credit book</h4><ul><li>Choose “On account” to sell on credit. Record payments under Customers. Send reminders on WhatsApp.</li></ul>
      <h4>End of day</h4><ul><li>Use Cash-up to count the drawer in each currency and see if you are over or short.</li></ul>
      <h4>Offline</h4><ul><li>Everything works without internet. Connect at least once every few days so your subscription stays confirmed.</li>
      <li>Download a backup every week (Settings → Backup & Data).</li></ul>
    </div>`, { wide: true });
}

// Show / hide the sidebar menu (desktop). The choice is remembered on this device.
function toggleSide() {
  const shell = $('.shell', app);
  if (!shell) return;
  const closed = shell.classList.toggle('side-closed');
  localStorage.setItem('tengesa-side', closed ? 'closed' : 'open');
  const b = $('#side-toggle', app);
  if (b) b.innerHTML = `<i data-i="${closed ? 'panel-left' : 'panel-left-close'}"></i>`;
}
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && $('#side-toggle')) { e.preventDefault(); toggleSide(); } });

export function lockTill() {
  S.user = null;
  route();
}

// auto-lock after inactivity
let lastActivity = Date.now();
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true }));
setInterval(() => {
  const min = Number(S.settings.autoLockMin) || 0;
  if (min && S.user && Date.now() - lastActivity > min * 60000 && !document.querySelector('.modal-wrap')) lockTill();
}, 15000);

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });

// ------------------------------------------------------------------ BOOT
(async function boot() {
  try {
    startIcons();
    startUpdates({
      // Only switch to a new version between sales, with no window open and nobody typing.
      isSafe: () => !S.cart.lines.length && !document.querySelector('.modal-wrap') && !(document.activeElement && document.activeElement.value),
      onUpdated: (v) => setTimeout(() => toast(`Tengesa POS was updated to version ${v}`), 800),
    });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await loadAll();
    await lic.evaluate();
    route(true);
    lic.start(usage).then(() => { route(); sync.start(); });
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="setup"><div class="setup-card"><h2>Something went wrong</h2><p>${esc(e.message)}</p><p class="muted small">This app needs a modern browser (Chrome, Edge, Firefox or Safari) and must be opened over https.</p><button class="btn primary" id="boot-reload">Reload</button></div></div>`;
    document.getElementById('boot-reload').onclick = () => location.reload();
  }
})();

export { money, curs };
