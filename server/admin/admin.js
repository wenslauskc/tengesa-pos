import { icon as I } from '/js/icons.js';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fd = (t) => t ? new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fdt = (t) => t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const ago = (t) => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
const until = (t) => { if (!t) return ''; const d = Math.round((t - Date.now()) / 86400000); return d > 1 ? `in ${d} days` : d === 1 ? 'tomorrow' : d === 0 ? 'today' : d === -1 ? 'yesterday' : `${-d} days ago`; };
const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const online = (t) => Date.now() - (t || 0) < 300000;
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const ava = (name, cls = '') => { const h = hue(name); return `<span class="ava ${cls}" style="background:hsl(${h} 80% 94%);color:hsl(${h} 55% 35%)">${esc(initials(name))}</span>`; };
const STATES = ['all', 'active', 'trial', 'grace', 'expired', 'suspended'];
const STATE_LABEL = { all: 'All', active: 'Paying', trial: 'Trial', grace: 'Grace', expired: 'Expired', suspended: 'Switched off' };

let token = sessionStorage.getItem('adm');
let tab = 'shops', shops = [], settings = null, filter = 'all', q = '';
let latestApp = '';
fetch('/api/info').then((r) => r.json()).then((d) => { latestApp = d.appVersion || ''; const el = $('#appver'); if (el) el.textContent = 'App v' + latestApp; }).catch(() => {});

function toast(m, err) { const t = $('#toast'); t.innerHTML = (err ? I('circle-alert') : I('circle-check')) + esc(m); t.className = 'show' + (err ? ' err' : ''); clearTimeout(t._h); t._h = setTimeout(() => t.className = '', 2600); }
async function api(path, body) {
  const r = await fetch('/api/admin/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { token = null; sessionStorage.removeItem('adm'); render(); throw new Error('Login required'); }
  if (!r.ok) throw new Error(d.error || 'Error');
  return d;
}
// A friendly confirm / prompt box. Resolves with true (or the typed text), or null if cancelled.
function ask({ title, text = '', ok = 'OK', danger = false, iconName = danger ? 'power-off' : 'circle-check', input = null, value = '', placeholder = '', area = false }) {
  return new Promise((resolve) => {
    const w = document.createElement('div'); w.className = 'mw';
    w.innerHTML = `<div class="modal" role="dialog"><div class="m-ico ${danger ? '' : 'green'}">${I(iconName)}</div><h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
      ${input !== null ? `<label class="f">${esc(input)}${area ? `<textarea class="in" id="m-in" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input class="in" id="m-in" value="${esc(value)}" placeholder="${esc(placeholder)}">`}</label>` : ''}
      <div class="m-foot"><button class="btn" data-x>Cancel</button><button class="btn ${danger ? 'd' : 'p'}" data-ok>${esc(ok)}</button></div></div>`;
    document.body.appendChild(w);
    const done = (v) => { w.remove(); document.removeEventListener('keydown', key); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', key);
    w.onclick = (e) => { if (e.target === w) done(null); };
    $('[data-x]', w).onclick = () => done(null);
    $('[data-ok]', w).onclick = () => done(input !== null ? $('#m-in', w).value : true);
    setTimeout(() => ($('#m-in', w) || $('[data-ok]', w)).focus(), 50);
  });
}

function render() {
  if (!token) return renderLogin();
  const closed = localStorage.getItem('adm-side') === 'closed';
  const NAV = [['shops', 'Shops', 'store'], ['payments', 'Payments', 'banknote'], ['vouchers', 'Vouchers', 'ticket'], ['settings', 'Settings', 'settings']];
  $('#root').innerHTML = `<div class="shell${closed ? ' closed' : ''}">
    <nav class="side"><div class="brand"><span class="logo">T</span><span><b>Tengesa</b><small>Admin</small></span></div>
      ${NAV.map(([k, v, ic]) => `<button class="nav ${k === tab ? 'on' : ''}" data-tab="${k}">${I(ic)}${v}</button>`).join('')}
      <div class="side-foot"><span class="mu xs" id="appver" style="padding:0 .85rem">${latestApp ? 'App v' + esc(latestApp) : ''}</span><button class="nav" id="logout">${I('log-out')}Log out</button></div>
    </nav>
    <div><header class="top"><button class="toggle" id="tg" title="Show or hide the menu">${I(closed ? 'panel-left' : 'panel-left-close')}</button><h1>${NAV.find((n) => n[0] === tab)[1]}</h1><span style="flex:1"></span>
      <button class="btn s gh" id="rf" title="Refresh">${I('refresh-cw')}<span>Refresh</span></button></header>
    <main id="main"><div class="empty">Loading…</div></main></div></div>`;
  $$('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; render(); });
  $('#logout').onclick = () => { token = null; sessionStorage.removeItem('adm'); render(); };
  $('#rf').onclick = () => render();
  $('#tg').onclick = () => {
    const sh = $('.shell');
    if (matchMedia('(max-width:800px)').matches) { sh.classList.toggle('open'); return; }
    const c = sh.classList.toggle('closed'); localStorage.setItem('adm-side', c ? 'closed' : 'open'); $('#tg').innerHTML = I(c ? 'panel-left' : 'panel-left-close');
  };
  ({ shops: renderShops, payments: renderPayments, vouchers: renderVouchers, settings: renderSettings })[tab]().catch((e) => toast(e.message, true));
}
function renderLogin() {
  $('#root').innerHTML = `<div class="login-bg"><div class="login"><span class="logo">T</span><h2>Tengesa Admin</h2><p class="mu">Your shops, payments and kill switch.</p>
    <form id="lf"><label class="f">Admin password<input class="in" type="password" name="pw" autofocus autocomplete="current-password"></label><button class="btn p" style="min-height:48px">Log in</button><p class="sm" id="le" style="color:var(--red);margin:0"></p></form></div></div>`;
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api('login', { password: e.target.pw.value }); token = r.token; sessionStorage.setItem('adm', token); render(); }
    catch (err) { $('#le').textContent = err.message === 'Error' ? 'Wrong password' : err.message; }
  };
}

// ---------------------------------------------------------------- SHOPS
async function renderShops() {
  const [ov, list, st] = await Promise.all([api('overview'), api('shops'), settings ? Promise.resolve(settings) : api('settings')]);
  shops = list; settings = st;
  const k = (label, v, sub, ic, color = '') => `<div class="kpi"><span class="k-ico ${color}">${I(ic)}</span><div class="k-l">${label}</div><div class="k-v">${v}</div><div class="mu xs">${sub}</div></div>`;
  $('#main').innerHTML = `
    ${ov.payments.simulated ? `<div class="banner">${I('triangle-alert')}<span><b>Demo payments mode.</b> Payments are simulated. Add your Paynow keys to <code>server/.env</code> to take real EcoCash, OneMoney and card payments.</span></div>` : ''}
    <div class="kpis">
      ${k('Shops', ov.shops, `<span class="dot ${ov.onlineNow ? 'on' : ''}"></span>${ov.onlineNow} online now`, 'store')}
      ${k('Paying', ov.active, `${ov.grace} in grace period`, 'circle-check', 'green')}
      ${k('On free trial', ov.trial, 'not paying yet', 'hourglass', 'blue')}
      ${k('Locked', ov.expired + ov.suspended, `${ov.suspended} switched off · ${ov.expired} expired`, 'power-off', 'red')}
      ${k('Monthly income', usd(ov.mrr), 'from paying shops', 'trending-up', 'green')}
      ${k('Received this month', usd(ov.revenueMonth), `all time ${usd(ov.revenueAll)}`, 'banknote', 'amber')}
    </div>
    <div class="bar"><div class="chips" id="chips"></div><span style="flex:1"></span><input class="in search" id="q" placeholder="Search shop, owner, phone, town" value="${esc(q)}" style="max-width:320px"></div>
    <div class="tw"><table class="shops-t"><thead><tr><th>Shop</th><th>Status</th><th>Paid until</th><th>Plan</th><th>Tills</th><th>Last seen</th><th class="r">Sales today</th><th class="r">Paid you</th><th>On / Off</th></tr></thead><tbody id="rows"></tbody></table></div>`;
  $('#q').oninput = (e) => { q = e.target.value; rows(); };
  rows();
}
function rows() {
  const counts = Object.fromEntries(STATES.map((s) => [s, s === 'all' ? shops.length : shops.filter((x) => x.state === s).length]));
  $('#chips').innerHTML = STATES.map((s) => `<button class="chip ${s === filter ? 'on' : ''}" data-f="${s}">${STATE_LABEL[s]}<i>${counts[s]}</i></button>`).join('');
  $$('[data-f]').forEach((b) => b.onclick = () => { filter = b.dataset.f; rows(); });
  const s = q.toLowerCase();
  const list = shops.filter((x) => (filter === 'all' || x.state === filter) && (!s || [x.name, x.phone, x.id, x.city, x.owner].some((v) => String(v || '').toLowerCase().includes(s))));
  $('#rows').innerHTML = list.map((x) => `<tr class="c" data-id="${x.id}">
    <td><div class="shop-cell">${ava(x.name)}<div><b>${esc(x.name)}</b><div class="mu sm">${[x.owner, x.phone, x.city].filter(Boolean).map(esc).join(' · ')}</div></div></div></td>
    <td><span class="pill t-${x.state}">${STATE_LABEL[x.state] || x.state}</span></td>
    <td class="num">${fd(x.paidUntil)}<div class="mu xs">${until(x.paidUntil)}</div></td><td>${esc(x.planName)}</td>
    <td class="num">${x.devicesActive} / ${x.deviceLimitEff}</td>
    <td class="sm"><span class="dot ${online(x.lastCheckin) ? 'on' : ''}"></span>${ago(x.lastCheckin)}</td>
    <td class="r num">${x.usage && x.usage.at ? x.usage.salesToday : '—'}</td><td class="r num b">${usd(x.totalPaid)}</td>
    <td>${killSwitch(x)}</td></tr>`).join('') || `<tr><td colspan="9"><div class="empty">${shops.length ? 'No shops match.' : 'No shops yet. They appear here when a shop starts its free trial.'}</div></td></tr>`;
  $$('tr[data-id]').forEach((r) => r.onclick = (e) => { if (!e.target.closest('.sw')) openShop(r.dataset.id); });
  $$('#rows .sw').forEach((b) => b.onclick = (e) => { e.stopPropagation(); flip(b.dataset.sw); });
}
const isOff = (x) => x.status === 'suspended';
const killSwitch = (x, big = false) => `<button class="sw ${isOff(x) ? 'off' : 'on'} ${big ? 'big' : ''}" data-sw="${x.id}" role="switch" aria-checked="${!isOff(x)}" title="${isOff(x) ? 'Switched off: tap to turn the shop back on' : 'On: tap to switch the shop off'}"><span class="track"></span>${big ? '' : `<span class="lbl">${isOff(x) ? 'OFF' : 'ON'}</span>`}</button>`;

// Turn a shop off (kill switch) or back on.
async function flip(id, msgDefault) {
  const x = shops.find((s) => s.id === id);
  if (isOff(x)) {
    if (!(await ask({ title: `Turn ${x.name} back on?`, text: 'All their tills unlock within about a minute and they can sell again.', ok: 'Turn on', iconName: 'power' }))) return;
    await act(id, 'unsuspend'); toast(`${x.name} is back on`);
  } else {
    const support = settings && settings.supportPhone ? ` WhatsApp ${settings.supportPhone}` : '';
    const msg = await ask({ title: `Switch off ${x.name}?`, danger: true, ok: 'Switch off',
      text: `Every till of this shop locks. Online tills lock within about a minute; offline ones when they next connect. <b>Their data stays safe</b> and comes back when you turn them on.`,
      input: 'Message on their screen', area: true, value: msgDefault || `Please pay your subscription to continue.${support}` });
    if (msg === null) return;
    await act(id, 'suspend', { message: msg }); toast(`${x.name} is switched off`);
  }
  rows();
  if ($('.drawer')) openShop(id);
}
async function act(shopId, action, extra = {}) {
  const r = await api('shop', { shopId, action, ...extra });
  if (r.shop) { const i = shops.findIndex((s) => s.id === shopId); if (i >= 0) shops[i] = r.shop; }
  return r;
}
function closeDrawer() { $$('.drawer, .veil').forEach((e) => e.remove()); }
async function openShop(id) {
  if (!settings) settings = await api('settings');
  const x = shops.find((s) => s.id === id);
  const keep = $('.drawer') ? $('.drawer').scrollTop : 0;
  closeDrawer();
  const v = document.createElement('div'); v.className = 'veil'; v.onclick = closeDrawer; document.body.appendChild(v);
  const d = document.createElement('div'); d.className = 'drawer'; document.body.appendChild(d);
  if (keep) d.style.animation = 'none';
  const plans = Object.entries(settings.plans);
  const off = isOff(x);
  const devs = Object.entries(x.devices || {});
  const wa = String(x.phone || '').replace(/\D/g, '').replace(/^0/, '263');
  d.innerHTML = `<div class="d-head">${ava(x.name, 'lg')}<div style="flex:1;min-width:0"><h2>${esc(x.name)}</h2><div style="margin-top:.3rem;display:flex;gap:.4rem;align-items:center;flex-wrap:wrap"><span class="pill t-${x.state}">${STATE_LABEL[x.state] || x.state}</span><span class="mu xs mono">${x.id}</span></div></div>
      <button class="btn ic gh" id="cl" title="Close">${I('x')}</button></div>
    <div class="d-body">
      <div class="ks ${off ? 'off' : 'on'}">
        <div class="ks-top"><span class="ks-ico">${I(off ? 'power-off' : 'power')}</span><div style="flex:1"><h3>${off ? 'Shop is switched OFF' : 'Shop is ON'}</h3>
          <p class="mu">${off ? 'All their tills are locked. Their data is safe.' : `All tills working. Offline tills lock by themselves after ${settings.offlineDays} days without reaching you.`}</p></div>${killSwitch(x, true)}</div>
        ${off && x.lockMessage ? `<div class="ks-msg"><span class="mu xs b">THEY SEE:</span><br>${esc(x.lockMessage)}</div>` : ''}
        ${off ? '' : `<div class="row"><button class="btn s dg" id="exp">${I('hourglass')}End subscription now</button><span class="mu xs">Locks them until they pay (instead of switching off).</span></div>`}
      </div>
      <div class="facts">
        <div class="fact"><span class="mu">Paid until</span><b class="num">${fd(x.paidUntil)}</b><span class="mu xs">${x.isTrial ? 'trial · ' : ''}${until(x.paidUntil)}</span></div>
        <div class="fact"><span class="mu">Paid you</span><b class="num">${usd(x.totalPaid)}</b><span class="mu xs">${esc(x.planName)} plan</span></div>
        <div class="fact"><span class="mu">Tills</span><b class="num">${x.devicesActive} of ${x.deviceLimitEff}</b><span class="mu xs">in use</span></div>
        <div class="fact"><span class="mu">Last seen</span><b><span class="dot ${online(x.lastCheckin) ? 'on' : ''}"></span>${ago(x.lastCheckin)}</b><span class="mu xs">joined ${fd(x.createdAt)}</span></div>
      </div>
      <div class="card"><h3>${I('user-round')}Contact</h3>
        <div class="row" style="align-items:center"><div style="flex:1">${[esc(x.owner), esc(x.phone), esc(x.email), esc(x.city), esc(x.type)].filter(Boolean).join(' · ') || '<span class="mu">No details</span>'}</div>
        ${wa ? `<a class="btn s go" href="https://wa.me/${wa}" target="_blank" rel="noopener">${I('message-circle')}WhatsApp</a>` : ''}</div>
        ${x.usage && x.usage.at ? `<p class="mu sm" style="margin:.7rem 0 0">${x.usage.products} products · ${x.usage.salesToday} sales today · ${x.usage.sales30} sales in 30 days</p>` : ''}
      </div>
      <div class="card"><h3>${I('key-round')}Owner forgot their PIN</h3>
        <p class="mu sm" style="margin:0 0 .7rem">Make a one-time code (valid 24 hours) and send it to the owner. On the till they tap <b>Forgot PIN?</b>, enter the code and choose a new PIN. Their data is not touched. Check it's really the owner first: phone them on ${esc(x.phone || 'their number')}.</p>
        <div class="row"><button class="btn s" id="pinr">${I('key-round')}Make a reset code</button>${x.pinResetWaiting ? '<span class="pill t-grace">A code is waiting</span>' : ''}</div>
        <div id="pinout"></div>
      </div>
      <div class="card"><h3>${I('banknote')}Record a payment</h3>
        <div class="grid g3"><label class="f">Months<select class="in" id="em">${[1, 2, 3, 6, 12].map((n) => `<option>${n}</option>`).join('')}</select></label>
          <label class="f">Plan<select class="in" id="ep">${plans.map(([k, p]) => `<option value="${k}" ${k === x.plan ? 'selected' : ''}>${esc(p.name)} $${p.price}</option>`).join('')}</select></label>
          <label class="f">Amount received $<input class="in" id="ea" type="number" step="0.01" placeholder="0.00"></label>
          <label class="f">Method<select class="in" id="emt"><option value="ecocash">EcoCash</option><option value="cash">Cash</option><option value="bank">Bank</option><option value="innbucks">InnBucks</option><option value="onemoney">OneMoney</option><option value="free">Free / gift</option></select></label>
          <label class="f" style="grid-column:span 2">Reference<input class="in" id="er" placeholder="EcoCash reference"></label></div>
        <div class="row" style="margin-top:.8rem"><button class="btn go" id="ext">${I('check')}Record and extend</button><span style="flex:1"></span>
          <label class="f" style="flex:0 1 170px">Or set paid-until<input class="in" type="date" id="pd"></label><button class="btn" id="setpd">Set date</button></div>
      </div>
      <div class="card"><h3>${I('monitor-smartphone')}Plan & tills</h3>
        <div class="row"><label class="f">Plan<select class="in" id="pp">${plans.map(([k, p]) => `<option value="${k}" ${k === x.plan ? 'selected' : ''}>${esc(p.name)} (${p.devices} tills)</option>`).join('')}</select></label>
          <label class="f">Custom till limit<input class="in" id="dl" type="number" min="1" value="${x.deviceLimit || ''}" placeholder="plan default"></label><button class="btn" id="setplan">Save</button></div>
        <div style="margin-top:.6rem">${devs.map(([did, dv]) => `<div class="dev ${dv.revoked ? 'gone' : ''}"><span class="dev-ico">${I(/mobile|android|iphone/i.test(dv.ua || '') ? 'smartphone' : 'laptop')}</span>
          <div style="flex:1;min-width:0"><b>${esc(dv.name)}</b> ${dv.revoked ? '<span class="tag red">logged out</span>' : ''}
            <div class="mu xs"><span class="dot ${online(dv.lastSeen) && !dv.revoked ? 'on' : ''}"></span>${ago(dv.lastSeen)} · v${esc(dv.appVersion || '?')}${latestApp && dv.appVersion && dv.appVersion !== latestApp ? ` <span class="tag blue" title="Updates itself when online and not in a sale">updating to v${esc(latestApp)}</span>` : ''} · <span class="mono">${did}</span></div></div>
          ${dv.revoked ? `<button class="btn s" data-restore="${did}">Allow again</button><button class="btn s gh" data-deld="${did}" title="Delete">${I('trash-2')}</button>` : `<button class="btn s dg" data-revoke="${did}">${I('log-out')}Log out</button>`}
          <button class="btn s gh" data-offl="${did}" title="Offline licence">${I('key-round')}</button></div>`).join('') || '<p class="mu sm">No tills yet.</p>'}</div>
      </div>
      <div class="card"><h3>${I('key-round')}Offline licence</h3>
        <p class="mu sm" style="margin-top:-.3rem">For a shop with no internet at all. Ask for the Device ID shown on their screen.</p>
        <div class="row"><label class="f">Device ID<input class="in mono" id="newdid" placeholder="D…"></label><button class="btn" id="offnew">Create licence</button></div><div id="offout"></div>
      </div>
      <div class="card"><h3>${I('sticky-note')}Details & notes</h3>
        <div class="grid g2"><label class="f">Shop name<input class="in" id="nn" value="${esc(x.name)}"></label><label class="f">Phone<input class="in" id="np" value="${esc(x.phone)}"></label></div>
        <label class="f" style="margin-top:.7rem">Private notes (only you see these)<textarea class="in" id="nt" placeholder="e.g. Pays on the 5th, prefers WhatsApp">${esc(x.notes || '')}</textarea></label>
        <div class="row" style="margin-top:.8rem"><button class="btn p" id="savenotes">${I('save')}Save</button><span style="flex:1"></span><button class="btn s dg" id="del">${I('trash-2')}Delete shop</button></div>
      </div>
    </div>`;
  if (keep) d.scrollTop = keep;
  const reopen = () => { rows(); openShop(id); };
  const on = (sel, fn) => { const e = $(sel, d); if (e) e.onclick = async () => { try { await fn(); } catch (err) { toast(err.message, true); } }; };
  on('#cl', closeDrawer);
  on('.ks .sw', () => flip(id));
  on('#exp', async () => { if (await ask({ title: `End ${x.name}'s subscription now?`, text: 'Their tills lock and ask them to pay. Paying unlocks them by itself.', ok: 'End now', danger: true, iconName: 'hourglass' })) { await act(id, 'expireNow'); toast('Subscription ended'); reopen(); } });
  on('#ext', async () => { await act(id, 'extend', { months: $('#em', d).value, plan: $('#ep', d).value, amount: $('#ea', d).value, method: $('#emt', d).value, ref: $('#er', d).value }); toast('Payment recorded'); reopen(); });
  on('#setpd', async () => { if (!$('#pd', d).value) return toast('Pick a date first', true); await act(id, 'setPaidUntil', { date: $('#pd', d).value + 'T23:59:59' }); toast('Date set'); reopen(); });
  on('#setplan', async () => { await act(id, 'plan', { plan: $('#pp', d).value, deviceLimit: $('#dl', d).value }); toast('Plan saved'); reopen(); });
  on('#savenotes', async () => { await act(id, 'notes', { notes: $('#nt', d).value, name: $('#nn', d).value, phone: $('#np', d).value }); toast('Saved'); reopen(); });
  on('#del', async () => {
    const t = await ask({ title: `Delete ${x.name} for good?`, text: 'This removes the shop, its licence and its synced data from your server. It cannot be undone.', danger: true, iconName: 'trash-2', ok: 'Delete', input: 'Type DELETE to confirm', placeholder: 'DELETE' });
    if (t !== 'DELETE') { if (t !== null) toast('Not deleted', true); return; }
    await act(id, 'delete'); shops = shops.filter((s) => s.id !== id); closeDrawer(); rows(); toast('Shop deleted');
  });
  const showLic = (lic) => { $('#offout', d).innerHTML = `<p class="sm">Send this to the shop on WhatsApp or SMS. They paste it under “Paste license”. Valid until paid-until plus grace days.</p><textarea class="in mono" readonly>${esc(lic)}</textarea><div class="row" style="margin-top:.5rem"><button class="btn s" id="cp">${I('copy')}Copy</button></div>`; $('#cp', d).onclick = () => { navigator.clipboard.writeText(lic); toast('Copied'); }; $('#offout', d).scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  on('#pinr', async () => {
    if (!(await ask({ title: `PIN reset code for ${x.name}?`, text: 'Anyone with this code and one of their tills can set a new owner PIN. Only send it to the real owner.', ok: 'Make code', iconName: 'key-round' }))) return;
    const r = await act(id, 'pinResetCode');
    const msg = `Your Tengesa POS PIN reset code is ${r.code} (valid 24 hours). On the till: tap "Forgot PIN?", choose "I have a code from support", type the code and pick a new PIN.`;
    $('#pinout', d).innerHTML = `<div class="bigcode">${esc(r.code)}</div><div class="row">${wa ? `<a class="btn s go" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">${I('message-circle')}Send on WhatsApp</a>` : ''}<button class="btn s" id="pincp">${I('copy')}Copy message</button></div>`;
    $('#pincp', d).onclick = () => { navigator.clipboard.writeText(msg); toast('Copied'); };
  });
  on('#offnew', async () => { const did = $('#newdid', d).value.trim().toUpperCase(); if (!did) return toast('Enter the Device ID', true); const r = await act(id, 'offlineLicense', { deviceId: did }); showLic(r.license); });
  $$('[data-revoke]', d).forEach((b) => b.onclick = async () => { if (await ask({ title: 'Log out this till?', text: 'It locks now and stops syncing. You can allow it again later.', ok: 'Log out', danger: true, iconName: 'log-out' })) { await act(id, 'revokeDevice', { deviceId: b.dataset.revoke }); toast('Till logged out'); reopen(); } });
  $$('[data-restore]', d).forEach((b) => b.onclick = async () => { await act(id, 'restoreDevice', { deviceId: b.dataset.restore }); toast('Till allowed again'); reopen(); });
  $$('[data-deld]', d).forEach((b) => b.onclick = async () => { await act(id, 'deleteDevice', { deviceId: b.dataset.deld }); reopen(); });
  $$('[data-offl]', d).forEach((b) => b.onclick = async () => { const r = await act(id, 'offlineLicense', { deviceId: b.dataset.offl }); showLic(r.license); });
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('.mw')) closeDrawer(); });

// ---------------------------------------------------------------- PAYMENTS
async function renderPayments() {
  const list = await api('payments');
  const paid = list.filter((p) => p.status === 'paid');
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const sum = (a) => a.reduce((s, p) => s + Number(p.amount || 0), 0);
  $('#main').innerHTML = `<div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><span class="k-ico green">${I('banknote')}</span><div class="k-l">Received this month</div><div class="k-v">${usd(sum(paid.filter((p) => p.createdAt >= month.getTime())))}</div></div>
      <div class="kpi"><span class="k-ico">${I('chart-line')}</span><div class="k-l">All time</div><div class="k-v">${usd(sum(paid))}</div><div class="mu xs">${paid.length} payments</div></div>
      <div class="kpi"><span class="k-ico amber">${I('clock')}</span><div class="k-l">Pending / failed</div><div class="k-v">${list.filter((p) => p.status !== 'paid').length}</div></div></div>
    <div class="tw"><table><thead><tr><th>Date</th><th>Shop</th><th>Plan</th><th class="r">Amount</th><th>Method</th><th>Status</th><th>Reference</th></tr></thead><tbody>
    ${list.map((p) => `<tr><td class="num sm">${fdt(p.createdAt)}</td><td><div class="shop-cell" style="min-width:0">${ava(p.shopName)}<b>${esc(p.shopName)}</b></div></td><td>${esc(p.plan)} × ${p.months} mo</td><td class="r num b">${usd(p.amount)}</td>
    <td style="text-transform:capitalize">${esc(p.method)} <span class="mu xs">${esc(p.source)}</span>${p.phone ? `<div class="mu xs">${esc(p.phone)}</div>` : ''}</td>
    <td><span class="pill ${p.status === 'paid' ? 't-active' : p.status === 'failed' ? 't-suspended' : 't-grace'}">${p.status}</span>${p.error ? `<div class="mu xs">${esc(p.error)}</div>` : ''}</td>
    <td class="mono mu">${esc(p.paynowRef || p.ref || p.id)}</td></tr>`).join('') || '<tr><td colspan="7"><div class="empty">No payments yet.</div></td></tr>'}</tbody></table></div>`;
}

// ---------------------------------------------------------------- VOUCHERS
async function renderVouchers() {
  if (!settings) settings = await api('settings');
  const list = await api('vouchers');
  $('#main').innerHTML = `<div class="card" style="margin-bottom:1rem"><h3>${I('ticket')}Create voucher codes</h3>
    <p class="mu sm" style="margin-top:-.3rem">Sell these for cash or EcoCash to your number, or through agents. The shop types the code in the app to activate.</p>
    <div class="row"><label class="f">Plan<select class="in" id="vp">${Object.entries(settings.plans).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join('')}</select></label>
    <label class="f">Months<select class="in" id="vm">${[1, 3, 6, 12].map((n) => `<option>${n}</option>`).join('')}</select></label>
    <label class="f">How many<input class="in" id="vc" type="number" value="5" min="1" max="200"></label>
    <label class="f" style="flex:2">Note<input class="in" id="vn" placeholder="e.g. Agent Tafadzwa, Mutare"></label><button class="btn p" id="vgo">${I('plus')}Create</button></div><div id="vout"></div></div>
    <div class="tw"><table><thead><tr><th>Code</th><th>Plan</th><th class="r">Value</th><th>Note</th><th>Created</th><th>Used by</th><th></th></tr></thead><tbody>
    ${list.map((v) => `<tr><td class="mono b">${v.code}</td><td>${esc(v.plan)} × ${v.months} mo</td><td class="r num">${usd(v.price)}</td><td>${esc(v.note)}</td><td class="sm">${fd(v.createdAt)}</td>
    <td>${v.redeemedBy ? `${esc(v.shopName || v.redeemedBy)}<div class="mu xs">${fd(v.redeemedAt)}</div>` : '<span class="pill t-active">unused</span>'}</td>
    <td class="r">${v.redeemedBy ? '' : `<button class="btn s gh" data-vdel="${v.code}" title="Delete">${I('trash-2')}</button>`}</td></tr>`).join('') || '<tr><td colspan="7"><div class="empty">No vouchers yet.</div></td></tr>'}</tbody></table></div>`;
  $('#vgo').onclick = async () => {
    try {
      const r = await api('vouchers', { plan: $('#vp').value, months: $('#vm').value, count: $('#vc').value, note: $('#vn').value });
      await renderVouchers();
      $('#vout').innerHTML = `<label class="f" style="margin-top:.8rem">${r.codes.length} new codes<textarea class="in mono" readonly>${r.codes.join('\n')}</textarea></label><div class="row" style="margin-top:.5rem"><button class="btn s" id="vcp">${I('copy')}Copy all</button></div>`;
      $('#vcp').onclick = () => { navigator.clipboard.writeText(r.codes.join('\n')); toast('Copied'); };
      toast(`${r.codes.length} codes created`);
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-vdel]').forEach((b) => b.onclick = async () => { if (await ask({ title: `Delete voucher ${b.dataset.vdel}?`, ok: 'Delete', danger: true, iconName: 'trash-2' })) { await api('voucher-delete', { code: b.dataset.vdel }); renderVouchers(); } });
}

// ---------------------------------------------------------------- SETTINGS
async function renderSettings() {
  settings = await api('settings');
  const s = settings;
  $('#main').innerHTML = `<form id="sf" style="max-width:860px;display:flex;flex-direction:column;gap:1rem">
    <div class="card"><h3>${I('tag')}Plans & prices (USD per month)</h3>
      ${Object.entries(s.plans).map(([k, p]) => `<div class="row" style="margin-bottom:.6rem"><label class="f">Name<input class="in" name="${k}.name" value="${esc(p.name)}"></label><label class="f" style="flex:0 1 110px">Price $<input class="in" name="${k}.price" type="number" step="0.01" value="${p.price}"></label>
        <label class="f" style="flex:0 1 90px">Tills<input class="in" name="${k}.devices" type="number" min="1" value="${p.devices}"></label><label class="f" style="flex:2">Description<input class="in" name="${k}.desc" value="${esc(p.desc)}"></label></div>`).join('')}
      <div class="row"><label class="f" style="flex:0 1 260px">Yearly: months charged for 12<input class="in" name="yearlyMonthsCharged" type="number" value="${s.yearlyMonthsCharged}"></label></div></div>
    <div class="card"><h3>${I('shield-check')}Rules</h3>
      <div class="grid g3"><label class="f">Free trial days<input class="in" name="trialDays" type="number" value="${s.trialDays}"></label>
      <label class="f">Grace days after expiry<input class="in" name="graceDays" type="number" value="${s.graceDays}"></label>
      <label class="f">Offline allowance (days)<input class="in" name="offlineDays" type="number" min="1" value="${s.offlineDays}"></label></div>
      <p class="mu sm" style="margin-bottom:0">Offline allowance is how long a till can work without reaching your server before it locks. Shorter means your kill switch reaches offline tills sooner; longer is kinder to shops with poor network.</p></div>
    <div class="card"><h3>${I('phone')}Support contact (shown in the app)</h3>
      <div class="grid g2"><label class="f">Name<input class="in" name="supportName" value="${esc(s.supportName)}"></label><label class="f">Phone / WhatsApp<input class="in" name="supportPhone" value="${esc(s.supportPhone)}" placeholder="0771234567"></label></div></div>
    <div class="card"><h3>${I('megaphone')}Announcement to all shops</h3>
      <input class="in" name="broadcast" value="${esc(s.broadcast)}" placeholder="e.g. New: stock take feature! Prices change on 1 March."></div>
    <div><button class="btn p" style="min-height:46px">${I('save')}Save settings</button></div></form>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { plans: {} };
    for (const [k, v] of f) {
      if (k.includes('.')) { const [p, field] = k.split('.'); (body.plans[p] = body.plans[p] || {})[field] = v; } else body[k] = v;
    }
    try { await api('settings', body); toast('Settings saved'); } catch (err) { toast(err.message, true); }
  };
}
render();
