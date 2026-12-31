import { DEFAULT_QUOTE_TERMS, showQuote } from './quotes.js';
import * as db from './db.js';
import { S, saveSettings, ROLES, money, baseCur, THEMES, PERM_GROUPS, APPROVABLE, rolePerms, DEFAULT_PERMS, shopLogo, bizInitials } from './state.js';
import { fiscalState, setFiscal, closeFiscalDay, verifyChain, fiscalRecords, queueCount, fdms, isVatShop } from './fiscal.js';
import { $, $$, esc, uid, toast, modal, confirmBox, promptBox, sha256, download, fmtDate, fmtDateTime, isoDay, DAY, whatsappLink, shrinkLogo } from './util.js';
import { BUSINESS_TYPES } from './templates.js';
import { APP_VERSION } from './license.js';
import { printHTML } from './receipt.js';
import { printerConfig, setPrinterOption, choosePrinter, testPrint, openDrawer, support, printerStatus } from './printer.js';

let lic; // license controller, set by main
export const setLicense = (l) => { lic = l; };
let sync;
export const setSync = (s) => { sync = s; };
let tab = 'business';

export async function hashPin(pin, salt) { return sha256(`${salt}:${pin}`); }

export function renderSettings(el, initialTab) {
  if (initialTab) tab = initialTab;
  const tabs = [['business', 'Business'], ['look', 'Look & colours'], ['money', 'Currencies & VAT'], ['receipt', 'Receipt & Till'], ['quotes', 'Quotations'], ['zimra', 'ZIMRA'], ['users', 'Staff & PINs'], ['subscription', 'Subscription'], ['data', 'Backup & Data']];
  el.innerHTML = `    <div class="seg wrap tabs">${tabs.map(([k, v]) => `<button class="${k === tab ? 'on' : ''}" data-t="${k}">${v}</button>`).join('')}</div>
    <div id="set-body"></div>`;
  $$('[data-t]', el).forEach((b) => b.onclick = () => { tab = b.dataset.t; renderSettings(el); });
  const body = $('#set-body', el);
  ({ business, look, money: moneyTab, receipt, quotes: quoteSettings, zimra, users, subscription, data })[tab](body, el);
}

// ---------------------------------------------------------------- ZIMRA (VAT + fiscalisation)
async function zimra(el) {
  const s = S.settings, f = await fiscalState();
  const ok = (v) => `<i data-i="${v ? 'circle-check' : 'circle-alert'}" class="${v ? 'green' : 'amber'}"></i>`;
  const today = f.dayOpen ? (await fiscalRecords(f.dayNo)).length : 0;
  const waiting = f.on ? await queueCount() : 0;
  el.innerHTML = `
  <div class="card narrow">
    <h3>VAT</h3>
    <div class="checklist">
      <div>${ok(s.taxId)} TIN <b>${esc(s.taxId || 'not set')}</b></div>
      <div>${ok(s.vatNo)} VAT number <b>${esc(s.vatNo || 'not set')}</b></div>
      <div>${ok(Number(s.taxRate) > 0)} VAT rate <b>${Number(s.taxRate) > 0 ? esc(String(s.taxRate)) + '%' : 'off'}</b></div>
    </div>
    <div class="btn-row"><button class="btn small" data-go="business">Edit TIN / VAT no.</button><button class="btn small" data-go="money">Edit VAT rate</button><a class="btn small" href="#vat">VAT report</a></div>
  </div>
  <div class="card narrow">
    <div class="card-head"><h3>Fiscal records</h3><label class="switch"><input type="checkbox" id="fz-on" ${f.on ? 'checked' : ''}><i></i></label></div>
    <p class="muted small">This till. ${fdms.connected ? 'Connected to ZIMRA.' : 'Not yet connected to ZIMRA: records are kept and sent once approved.'}</p>
    ${f.on ? `
    <label class="form">ZIMRA device ID<input class="input mono" id="fz-dev" value="${esc(f.deviceId)}" placeholder="from ZIMRA" maxlength="20"></label>
    <div class="fz-grid">
      <div><span class="muted small">Fiscal day</span><b>${f.dayNo || '—'}</b><span class="tag ${f.dayOpen ? 'good' : ''}">${f.dayOpen ? 'open' : 'closed'}</span></div>
      <div><span class="muted small">Today</span><b>${today}</b><span class="muted small">receipts</span></div>
      <div><span class="muted small">All time</span><b>${f.globalNo}</b><span class="muted small">receipts</span></div>
      <div><span class="muted small">Waiting for ZIMRA</span><b>${waiting}</b></div>
    </div>
    <div class="btn-row">
      <button class="btn" id="fz-close" ${f.dayOpen ? '' : 'disabled'}><i data-i="calendar-clock"></i>Close fiscal day</button>
      <button class="btn" id="fz-check"><i data-i="shield-check"></i>Check records</button>
    </div>
    <div id="fz-out"></div>
    ${(f.days || []).length ? `<h4>Closed days</h4><div class="list">${f.days.slice(0, 7).map((d) => `<div class="list-row"><span class="grow"><b>Day ${d.no}</b> <span class="muted small">${fmtDate(d.openedAt)}</span></span><span class="muted small">${d.receipts} · ${d.credits} CN</span><b>${money(d.sales - d.refunds)}</b><button class="btn ghost small" data-zday="${d.no}"><i data-i="printer"></i></button></div>`).join('')}</div>` : ''}` : ''}
  </div>`;
  $$('[data-go]', el).forEach((b) => b.onclick = () => { $(`.tabs [data-t="${b.dataset.go}"]`).click(); });
  $('#fz-on', el).onchange = async (e) => {
    if (!e.target.checked && !(await confirmBox('Stop fiscal records on this till?', { danger: true, ok: 'Stop' }))) { e.target.checked = true; return; }
    await setFiscal({ on: e.target.checked }); zimra(el);
  };
  const dev = $('#fz-dev', el);
  if (dev) dev.onchange = async () => { await setFiscal({ deviceId: dev.value.trim().toUpperCase() }); toast('Saved'); };
  const cl = $('#fz-close', el);
  if (cl) cl.onclick = async () => {
    if (!(await confirmBox('Close today’s fiscal day?', { ok: 'Close day' }))) return;
    const d = await closeFiscalDay();
    if (d) { printHTML(fiscalZ(d, await fiscalState())); toast(`Day ${d.no} closed`); }
    zimra(el);
  };
  const ck = $('#fz-check', el);
  if (ck) ck.onclick = async () => {
    const r = await verifyChain();
    $('#fz-out', el).innerHTML = r.problems.length
      ? `<div class="warn-box"><b>${r.problems.length} problem(s)</b><br>${r.problems.slice(0, 8).map(esc).join('<br>')}</div>`
      : `<div class="ok-box">All ${r.count} records intact.</div>`;
  };
  $$('[data-zday]', el).forEach((b) => b.onclick = async () => { const st = await fiscalState(); printHTML(fiscalZ(st.days.find((d) => d.no === Number(b.dataset.zday)), st)); });
}
function fiscalZ(d, f) {
  const st = S.settings;
  const t = (x) => `${fmtDate(x)} ${new Date(x).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  return `<div class="receipt w${st.printerWidth}">
    <div class="c b big">${esc(st.bizName)}</div>
    ${st.taxId ? `<div class="c">TIN: ${esc(st.taxId)}</div>` : ''}${st.vatNo ? `<div class="c">VAT No: ${esc(st.vatNo)}</div>` : ''}
    <div class="hr"></div><div class="c b">FISCAL DAY REPORT</div>
    <div>Device: ${esc(f.deviceId || 'not registered')}</div><div>Day: ${d.no}</div>
    <div>Opened: ${t(d.openedAt)}</div><div>Closed: ${t(d.closedAt)}</div>
    <div class="hr"></div>
    <table><tr><td>Receipts</td><td class="r">${d.receipts}</td></tr><tr><td>Sales</td><td class="r">${money(d.sales)}</td></tr>
    <tr><td>Credit notes</td><td class="r">${d.credits}</td></tr><tr><td>Refunds</td><td class="r">-${money(d.refunds)}</td></tr>
    <tr class="b"><td>Net</td><td class="r">${money(d.sales - d.refunds)}</td></tr><tr><td>VAT</td><td class="r">${money(d.vat)}</td></tr></table>
  </div>`;
}

function bindForm(form, keys, after) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const patch = {};
    for (const k of keys) {
      const i = form.elements[k];
      if (!i) continue;
      patch[k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Number(i.value) : i.value.trim();
    }
    await saveSettings(patch);
    toast('Settings saved');
    after && after();
  };
}

function business(el, page) {
  const s = S.settings;
  el.innerHTML = `<form class="card form narrow">
    <div class="brand-row">
      <div class="brand-logo" id="lg-box" title="Your logo">${shopLogo() ? `<img src="${shopLogo()}" alt="">` : `<span>${esc(bizInitials())}</span>`}</div>
      <div class="grow"><b>Your logo</b> <span class="muted small">(optional)</span>
        <div class="btn-row" style="margin:0"><button type="button" class="btn small" id="lg-add"><i data-i="upload"></i>${shopLogo() ? 'Change logo' : 'Upload logo'}</button>${shopLogo() ? '<button type="button" class="btn small ghost" id="lg-rm"><i data-i="trash-2"></i>Remove</button>' : ''}</div>
        <input type="file" id="lg-file" accept="image/png,image/jpeg,image/webp" hidden>
      </div>
    </div>
    <label>Business name<input class="input" name="bizName" value="${esc(s.bizName)}" required></label>
    <label>Motto / slogan <span class="muted small">(optional)</span><input class="input" name="motto" value="${esc(s.motto || '')}" maxlength="60" placeholder="e.g. Quality you can trust"></label>
    <label>Type of business<select class="input" name="bizType">${Object.entries(BUSINESS_TYPES).map(([k, v]) => `<option value="${k}" ${k === s.bizType ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
    <div class="row"><label class="grow">Phone<input class="input" name="phone" value="${esc(s.phone)}"></label>
    <label class="grow">Email<input class="input" name="email" type="email" value="${esc(s.email || '')}" placeholder="shown on quotations"></label></div>
    <label>Address<input class="input" name="address" value="${esc(s.address)}" placeholder="e.g. Shop 4, Main Street"></label>
    <label>Town / City<input class="input" name="city" value="${esc(s.city)}" placeholder="e.g. Harare, Bulawayo, Mutare"></label>
    <div class="row"><label class="grow">BP / TIN number<input class="input" name="taxId" value="${esc(s.taxId)}"></label>
    <label class="grow">VAT number<input class="input" name="vatNo" value="${esc(s.vatNo)}"></label></div>
    <button class="btn primary">Save</button></form>`;
  bindForm($('form', el), ['bizName', 'motto', 'bizType', 'phone', 'email', 'address', 'city', 'taxId', 'vatNo'], () => { document.dispatchEvent(new Event('tengesa:shell')); business(el); });
  const setLogo = async (logo) => { await saveSettings({ logo }); document.dispatchEvent(new Event('tengesa:shell')); business(el); toast(logo ? 'Logo saved. It now shows across the app.' : 'Logo removed'); };
  $('#lg-add', el).onclick = () => $('#lg-file', el).click();
  $('#lg-box', el).onclick = () => $('#lg-file', el).click();
  $('#lg-file', el).onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { await setLogo(await shrinkLogo(file)); } catch (err) { toast(err.message, 'err'); }
  };
  const rm = $('#lg-rm', el);
  if (rm) rm.onclick = async () => { if (await confirmBox('Remove your logo? Your initials will show instead.', { ok: 'Remove' })) setLogo(''); };
}

function look(el) {
  el.innerHTML = `<div class="card narrow">
    <h3>Colours</h3>
    <div class="themes">${Object.entries(THEMES).map(([k, t]) => `<button class="theme-card ${k === S.settings.theme ? 'on' : ''}" data-th="${k}" style="--tp-brand:${t.brand}">
      <div class="theme-prev"><div class="tp-side" style="background:${t.side}"><i></i><i></i><i></i><i></i></div><div class="tp-main"><b></b><b></b><b></b><b></b></div></div>
      <span>${esc(t.label)}</span></button>`).join('')}</div></div>`;
  $$('[data-th]', el).forEach((b) => b.onclick = async () => { await saveSettings({ theme: b.dataset.th }); look(el); toast('Colours updated'); });
}

function moneyTab(el) {
  const s = S.settings;
  el.innerHTML = `<form class="card form narrow">
    <h3>Currencies</h3>
    ${s.currencies.map((c, i) => `<div class="row cur-row">
      <label class="check">${i === 0 ? '<input type="checkbox" checked disabled>' : `<input type="checkbox" name="on${i}" ${c.on ? 'checked' : ''}>`} <b>${esc(c.code)}</b></label>
      <label class="grow">Symbol<input class="input" name="sym${i}" value="${esc(c.symbol)}"></label>
      <label class="grow">${i === 0 ? 'Base currency' : `1 ${esc(s.currencies[0].code)} =`}<input class="input" name="rate${i}" type="number" step="any" min="0" value="${c.rate}" ${i === 0 ? 'disabled' : ''}></label>
    </div>`).join('')}
    <h3>VAT</h3>
    <div class="row"><label class="grow">VAT rate %<input class="input" name="taxRate" type="number" step="0.01" min="0" value="${s.taxRate}"></label>
    <label class="check grow"><input type="checkbox" name="taxInclusive" ${s.taxInclusive ? 'checked' : ''}> Prices already include VAT</label></div>
    <p class="muted small">0 if not VAT registered. Zimbabwe: 15.5%.</p>
    <button class="btn primary">Save</button></form>`;
  const f = $('form', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const currencies = s.currencies.map((c, i) => ({
      ...c, symbol: f.elements['sym' + i].value || c.code, on: i === 0 ? true : f.elements['on' + i].checked,
      rate: i === 0 ? 1 : Math.max(0.000001, Number(f.elements['rate' + i].value) || c.rate),
    }));
    await saveSettings({ currencies, taxRate: Math.max(0, Number(f.taxRate.value) || 0), taxInclusive: f.taxInclusive.checked });
    await db.kvSet('ratesUpdated', Date.now());
    toast('Saved');
  };
}

function quoteSettings(el) {
  const s = S.settings;
  el.innerHTML = `<form class="card form narrow">
    <h3><i data-i="file-text"></i>Quotations</h3>
    <label>Quotes are valid for (days)<input class="input" name="quoteValidDays" type="number" min="1" max="365" value="${Number(s.quoteValidDays) || 7}"></label>
    <label>Terms and conditions <span class="muted small">(one per line)</span><textarea class="input" name="quoteTerms" rows="6">${esc(s.quoteTerms ?? DEFAULT_QUOTE_TERMS)}</textarea></label>
    <div class="btn-row"><button class="btn primary">Save</button><button type="button" class="btn" id="qs-preview"><i data-i="eye"></i>See an example</button></div></form>`;
  const f = $('form', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    await saveSettings({ quoteValidDays: Math.max(1, Number(f.quoteValidDays.value) || 7), quoteTerms: f.quoteTerms.value.trim() });
    toast('Saved');
  };
  $('#qs-preview', el).onclick = () => {
    const sample = S.products.filter((p) => p.active !== false).slice(0, 3);
    const lines = (sample.length ? sample : [{ id: '', name: 'Example item', price: 1000, unit: 'each' }]).map((p, i) => ({ pid: p.id, name: p.name, price: p.price, qty: i + 1, unit: p.unit || 'each', disc: 0, code: p.code || '' }));
    const sub = lines.reduce((a, l) => a + l.price * l.qty, 0);
    const r = (Number(s.taxRate) || 0) / 100;
    const tax = r ? (s.taxInclusive ? sub - Math.round(sub / (1 + r)) : Math.round(sub * r)) : 0;
    showQuote({ id: 'example', no: 'Q-01-0001', ts: Date.now(), validUntil: Date.now() + (Number(f.quoteValidDays.value) || 7) * 864e5, status: 'example',
      customer: { name: 'Example Customer (Pvt) Ltd', contact: 'Mr T. Moyo', phone: '0771234567', address: '12 Main Street, Bulawayo' },
      lines, subtotal: sub, discount: 0, tax, total: s.taxInclusive ? sub : sub + tax, taxRate: Number(s.taxRate) || 0, taxInclusive: !!s.taxInclusive,
      notes: 'This is an example. Save your settings, then make a real quotation from the till.', userName: S.user.name });
  };
}

function receipt(el) {
  printerCard(el);
  const s = S.settings;
  el.insertAdjacentHTML('beforeend', `<form class="card form narrow" id="rc-form">
    <h3>Receipt</h3>
    <label>Extra line at top<input class="input" name="receiptHeader" value="${esc(s.receiptHeader)}" placeholder="e.g. Open 7 days a week"></label>
    <label>Message at bottom<input class="input" name="receiptFooter" value="${esc(s.receiptFooter)}"></label>
    <label>Printer paper width<select class="input" name="printerWidth"><option value="58" ${s.printerWidth == 58 ? 'selected' : ''}>58mm (small thermal)</option><option value="80" ${s.printerWidth == 80 ? 'selected' : ''}>80mm (large thermal)</option><option value="210" ${s.printerWidth == 210 ? 'selected' : ''}>A4 paper</option></select></label>
    <label class="check"><input type="checkbox" name="autoPrint" ${s.autoPrint ? 'checked' : ''}> Print receipt after every sale</label>
    <label class="check"><input type="checkbox" name="fastCheckout" ${s.fastCheckout !== false ? 'checked' : ''}> Finish the sale when it is fully paid</label>
    <label class="check"><input type="checkbox" name="logoOnReceipt" ${s.logoOnReceipt !== false ? 'checked' : ''}> Print my logo on receipts</label>
    <h3>Till rules</h3>
    <label class="check"><input type="checkbox" name="askQty" ${s.askQty ? 'checked' : ''}> Ask the quantity for every item</label>
    <label class="check"><input type="checkbox" name="allowNegativeStock" ${s.allowNegativeStock ? 'checked' : ''}> Allow selling items even when stock shows 0</label>
    <h3>Product codes</h3>
    <label>New product codes<select class="input" name="codePrefix">
      <option value="auto" ${s.codePrefix === 'auto' ? 'selected' : ''}>From the category, e.g. BAK-001, DAI-002</option>
      <option value="num" ${s.codePrefix === 'num' ? 'selected' : ''}>Numbers only, e.g. 1001, 1002</option>
      <option value="off" ${s.codePrefix === 'off' ? 'selected' : ''}>Don't suggest codes (I'll type my own)</option></select></label>
    <label class="check"><input type="checkbox" name="showCodes" ${s.showCodes !== false ? 'checked' : ''}> Show codes on the sell screen</label>
    <label>Default low-stock alert level<input class="input" name="lowStockDefault" type="number" min="0" step="any" value="${s.lowStockDefault}"></label>
    <label>Lock screen after inactivity<select class="input" name="autoLockMin">${[[0, 'Never'], [2, '2 minutes'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes']].map(([v, l]) => `<option value="${v}" ${Number(s.autoLockMin) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <button class="btn primary">Save</button></form>`);
  const f = $('#rc-form', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    await saveSettings({
      receiptHeader: f.receiptHeader.value.trim(), receiptFooter: f.receiptFooter.value.trim(), printerWidth: Number(f.printerWidth.value),
      autoPrint: f.autoPrint.checked, fastCheckout: f.fastCheckout.checked, logoOnReceipt: f.logoOnReceipt.checked, allowNegativeStock: f.allowNegativeStock.checked, askQty: f.askQty.checked, codePrefix: f.codePrefix.value, showCodes: f.showCodes.checked,
      lowStockDefault: Number(f.lowStockDefault.value) || 0, autoLockMin: Number(f.autoLockMin.value),
    });
    toast('Saved');
  };
}

function printerCard(el) {
  const c = printerConfig(), sup = support(), st = printerStatus();
  const opts = [['browser', 'Normal print', 'printer'], ['usb', 'USB', 'plug'], ['bluetooth', 'Bluetooth', 'bluetooth'], ['serial', 'Serial / COM', 'cable']];
  const can = { browser: true, usb: sup.usb, bluetooth: sup.bluetooth, serial: sup.serial };
  el.innerHTML = `<div class="card narrow" id="pr-card">
    <div class="card-head"><h3>Printer</h3>${c.type !== 'browser' ? `<span class="tag ${st.connected ? 'good' : ''}">${st.connected ? 'connected' : 'not connected'}</span>` : ''}</div>
    <div class="pr-types">${opts.map(([k, label]) => `<button type="button" class="method ${c.type === k ? 'on' : ''}" data-pt="${k}" ${can[k] ? '' : 'disabled'}>${label}</button>`).join('')}</div>
    ${!sup.secure ? '<div class="warn-box">Direct printing works on https, or on the computer running Tengesa (localhost).</div>' : ''}
    ${c.type !== 'browser' ? `<p class="muted small">${c.name ? esc(c.name) : 'No printer chosen'}</p>
    ${c.type === 'serial' ? `<label class="form">Speed (baud)<select class="input" id="pr-baud">${[9600, 19200, 38400, 115200].map((b) => `<option ${Number(c.baud || 9600) === b ? 'selected' : ''}>${b}</option>`).join('')}</select></label>` : ''}
    <label class="check"><input type="checkbox" id="pr-drawer" ${c.drawer ? 'checked' : ''}> Open cash drawer on cash sales</label>
    <div class="btn-row"><button type="button" class="btn" id="pr-pick">${c.name ? 'Change printer' : 'Choose printer'}</button><button type="button" class="btn primary" id="pr-test">Test print</button>${c.drawer ? '<button type="button" class="btn" id="pr-open">Open drawer</button>' : ''}</div>` : ''}
  </div>`;
  const pick = async (type) => {
    try {
      const baud = $('#pr-baud', el) ? Number($('#pr-baud', el).value) : undefined;
      const r = await choosePrinter(type, { baud });
      if (r) toast(`${r.name} connected`);
    } catch (e) { if (e.name !== 'NotFoundError') toast(e.message, 'err'); }
    receipt(el);
  };
  $$('[data-pt]', el).forEach((b) => b.onclick = () => {
    const t = b.dataset.pt;
    if (t === 'browser') { choosePrinter('browser'); receipt(el); return; }
    setPrinterOption({ type: t, name: c.type === t ? c.name : '' });
    pick(t);
  });
  const pk = $('#pr-pick', el); if (pk) pk.onclick = () => pick(c.type);
  const dr = $('#pr-drawer', el); if (dr) dr.onchange = () => { setPrinterOption({ drawer: dr.checked }); receipt(el); };
  const bd = $('#pr-baud', el); if (bd) bd.onchange = () => setPrinterOption({ baud: Number(bd.value) });
  const ts = $('#pr-test', el); if (ts) ts.onclick = async () => { try { await testPrint(); toast('Test sent to printer'); } catch (e) { toast(e.message, 'err'); } receipt(el); };
  const op = $('#pr-open', el); if (op) op.onclick = async () => { try { await openDrawer(); } catch (e) { toast(e.message, 'err'); } };
}

function users(el) {
  const roleCount = (r) => S.users.filter((u) => u.role === r && u.active !== false).length;
  const cell = (role, k) => `<td class="c"><label class="switch"><input type="checkbox" data-role="${role}" data-perm="${k}" ${rolePerms(role).includes(k) ? 'checked' : ''}><i></i></label></td>`;
  el.innerHTML = `<div class="two-col staff-page">
    <div class="card">
      <div class="card-head"><h3>Staff</h3><button class="btn primary small" id="u-add">+ Add staff</button></div>
      <div class="list">${S.users.map((u) => `<div class="list-row"><span class="avatar role-${u.role}">${esc(u.name[0] || '?')}</span>
        <span class="grow"><b>${esc(u.name)}</b><div class="muted small">${ROLES[u.role]}${u.active === false ? ' · disabled' : ''}</div></span>
        <span class="role-pill role-${u.role}">${u.role === 'cashier' ? 'Till' : 'Back office'}</span>
        <button class="btn small" data-edit="${u.id}">Edit</button></div>`).join('')}</div>
      <div class="info-box small role-explain">
        <div><b>Owner</b>: everything, including settings and subscription.</div>
        <div><b>Manager</b> and <b>Cashier</b>: only what you switch on here. Staff with “Dashboard, reports and profit” get the back office; others get the simple till.</div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3>What each role can do</h3><button class="btn ghost small" id="p-reset">Reset</button></div>
      <table class="table perms"><thead><tr><th></th><th class="c">Owner</th><th class="c">Manager <span class="muted">(${roleCount('manager')})</span></th><th class="c">Cashier <span class="muted">(${roleCount('cashier')})</span></th></tr></thead>
      <tbody>${PERM_GROUPS.map((g) => `<tr class="grp"><td colspan="4">${esc(g.title)}</td></tr>${g.items.map(([k, label]) => `<tr><td>${esc(label)}${APPROVABLE.includes(k) ? ' <span class="muted small" title="A manager can approve this with their PIN"><i data-i="lock-keyhole"></i></span>' : ''}</td><td class="c owner-tick"><i data-i="check"></i></td>${cell('manager', k)}${cell('cashier', k)}</tr>`).join('')}`).join('')}</tbody></table>
      <p class="muted small"><i data-i="lock-keyhole"></i> A manager can approve with their PIN.</p>
    </div>
  </div>`;
  $('#u-add', el).onclick = () => editUser(null, () => users(el));
  $$('[data-edit]', el).forEach((b) => b.onclick = () => editUser(S.users.find((u) => u.id === b.dataset.edit), () => users(el)));
  $$('[data-perm]', el).forEach((c) => c.onchange = async () => {
    const perms = { manager: rolePerms('manager'), cashier: rolePerms('cashier') };
    const set = new Set(perms[c.dataset.role]);
    if (c.checked) set.add(c.dataset.perm); else set.delete(c.dataset.perm);
    perms[c.dataset.role] = [...set];
    await saveSettings({ perms, cashierCanDiscount: false, cashierCanEditPrice: false });
    toast('Saved. Applies on every till.');
  });
  $('#p-reset', el).onclick = async () => {
    if (!(await confirmBox('Go back to the recommended permissions?'))) return;
    await saveSettings({ perms: { manager: [...DEFAULT_PERMS.manager], cashier: [...DEFAULT_PERMS.cashier] }, cashierCanDiscount: false, cashierCanEditPrice: false });
    users(el);
  };
}

export function editUser(u, done, { forceOwner = false } = {}) {
  const m = modal(`<div class="modal-head"><h3>${u ? 'Edit staff' : forceOwner ? 'Create owner account' : 'Add staff'}</h3></div>
    <form class="modal-body form">
      <label>Name<input class="input" name="name" required value="${esc(u?.name || '')}" autofocus></label>
      <label>Role<select class="input" name="role" ${forceOwner || (u && u.id === S.user?.id) ? 'disabled' : ''}>${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${(u?.role || (forceOwner ? 'owner' : 'cashier')) === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>${u ? 'New PIN (leave blank to keep)' : 'PIN (4–6 digits)'}<input class="input big pin-input" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" ${u ? '' : 'required'}></label>
      ${u && !forceOwner ? `<label class="check"><input type="checkbox" name="active" ${u.active === false ? '' : 'checked'} ${u.id === S.user?.id ? 'disabled' : ''}> Account active</label>` : ''}
    </form>
    <div class="modal-foot">${u && u.id !== S.user?.id ? '<button class="btn danger-ghost" data-del>Delete</button>' : ''}<span class="spacer"></span>${forceOwner ? '' : '<button class="btn" data-close>Cancel</button>'}<button class="btn primary" data-ok>Save</button></div>`, { dismissable: !forceOwner });
  const f = $('form', m.el);
  const go = async (e) => {
    e && e.preventDefault();
    const name = f.name.value.trim();
    const pin = f.pin.value.trim();
    if (!name) return toast('Enter a name', 'err');
    if ((!u || pin) && !/^\d{4,6}$/.test(pin)) return toast('PIN must be 4 to 6 numbers', 'err');
    const role = forceOwner ? 'owner' : f.role.disabled ? u.role : f.role.value;
    if (u && u.role === 'owner' && role !== 'owner' && S.users.filter((x) => x.role === 'owner' && x.active !== false).length < 2) return toast('You need at least one owner', 'err');
    const obj = u || { id: uid('u'), createdAt: Date.now(), active: true };
    obj.name = name; obj.role = role;
    if (f.active && !f.active.disabled) obj.active = f.active.checked;
    if (pin) {
      const clash = await Promise.all(S.users.filter((x) => x !== u && x.active !== false).map(async (x) => (await hashPin(pin, x.salt)) === x.pinHash));
      if (clash.some(Boolean)) return toast('Another staff member uses that PIN. Choose a different one.', 'err');
      obj.salt = uid();
      obj.pinHash = await hashPin(pin, obj.salt);
    }
    await db.put('users', obj);
    if (!u) S.users.push(obj);
    m.close();
    toast('Saved');
    done && done(obj);
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
  const d = $('[data-del]', m.el);
  if (d) d.onclick = async () => {
    if (u.role === 'owner' && S.users.filter((x) => x.role === 'owner').length < 2) return toast('You need at least one owner', 'err');
    if (!(await confirmBox(`Delete ${u.name}? Their past sales stay in the records.`, { danger: true, ok: 'Delete' }))) return;
    await db.del('users', u.id);
    S.users = S.users.filter((x) => x !== u);
    m.close();
    done && done();
  };
}

// ------------------------------------------------------------------ SUBSCRIPTION
export function subscriptionCard() {
  const L = lic.state;
  const shop = L.shop || {};
  const c = L.claims;
  const pu = (c && c.pu) || shop.paidUntil;
  const daysLeft = pu ? Math.ceil((pu - Date.now()) / DAY) : 0;
  const trial = c ? c.trial : shop.isTrial;
  const planName = (L.info?.plans?.[c?.plan || shop.plan]?.name) || 'Starter';
  return `<div class="card sub-card ${daysLeft <= 3 ? 'warn' : ''}">
    <div class="muted">${trial ? 'Free trial' : `${esc(planName)} plan`}</div>
    <div class="stat-v">${pu ? (daysLeft >= 0 ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : `Expired ${-daysLeft} day(s) ago`) : '—'}</div>
    <div class="muted small">${pu ? `Paid until ${fmtDate(pu)}` : ''}${L.lastCheckin ? ` · checked ${fmtDateTime(L.lastCheckin)}` : ''}</div>
    <div class="muted small">Shop ID: <b>${esc(L.shopId || '—')}</b> · Device ID: <b>${esc(L.deviceId || '—')}</b></div>
  </div>`;
}

function subscription(el) {
  const L = lic.state;
  const sup = L.info?.support || {};
  el.innerHTML = `<div class="narrow">
    ${subscriptionCard()}
    <div class="btn-row">
      <button class="btn primary big" id="sub-pay"><i data-i="credit-card"></i>Pay / Renew subscription</button>
      <button class="btn" id="sub-code"><i data-i="ticket"></i>Enter voucher code</button>
    </div>
    <div class="card">
      <h3>Tills & sync</h3>
      <p class="muted small">Tills share everything and work offline.</p>
      <p id="sync-line" class="small"></p>
      <div class="btn-row"><button class="btn" id="sync-now"><i data-i="refresh-cw"></i>Sync now</button><button class="btn primary" id="sub-link">+ Add a till or phone</button></div>
      <span id="link-out"></span>
      ${(L.shop?.tills && Object.keys(L.shop.tills).length) ? `<div class="list">${Object.entries(L.shop.tills).map(([id, n]) => `<div class="list-row"><span class="grow">${esc(n)}</span>${id === L.deviceId ? '<span class="tag good">this till</span>' : ''}</div>`).join('')}</div>` : ''}
      <p class="muted small">Your plan: ${L.shop?.deviceLimit || 1} till(s).</p>
    </div>
    ${sup.phone ? `<div class="card"><h3>Need help?</h3><p>${esc(sup.name || 'Support')}: <b>${esc(sup.phone)}</b></p>
      <a class="btn wa" target="_blank" href="${whatsappLink(sup.phone, `Hi, I need help with Tengesa POS. Shop ID ${L.shopId}, device ${L.deviceId}.`)}">WhatsApp support</a></div>` : ''}
    <p class="muted small">Tengesa POS v${APP_VERSION}</p>
  </div>`;
  const line = () => {
    const st = sync.state;
    $('#sync-line', el).innerHTML = st.pending ? `<i data-i="hourglass"></i>${st.pending} change(s) waiting to sync${navigator.onLine ? '' : ' (offline)'}` : st.lastSync ? `<i data-i="circle-check"></i>Up to date · last synced ${new Date(st.lastSync).toLocaleTimeString()}` : 'Not synced yet';
  };
  line();
  $('#sync-now', el).onclick = async () => { await sync.syncNow(); line(); toast(sync.state.error ? sync.state.error : 'Synced', sync.state.error ? 'err' : 'ok'); };
  $('#sub-pay', el).onclick = () => payFlow(() => subscription(el));
  $('#sub-code', el).onclick = () => voucherFlow(() => subscription(el));
  $('#sub-link', el).onclick = async () => {
    try {
      const r = await lic.linkCode();
      $('#link-out', el).innerHTML = `Code: <b class="big-code">${r.code}</b> <span class="muted small">(valid ${r.expiresInMinutes} min)</span>`;
    } catch (e) { toast(navigator.onLine ? e.message : 'You need internet to link a device', 'err'); }
  };
}

export async function voucherFlow(done) {
  const code = await promptBox('Enter voucher code', { placeholder: 'TNG…', ok: 'Activate' });
  if (!code) return;
  try {
    await lic.redeem(code);
    toast('Voucher applied. Thank you!');
    done && done();
  } catch (e) { toast(navigator.onLine ? e.message : 'You need internet to use a voucher', 'err'); }
}

export async function payFlow(done) {
  let info = lic.state.info;
  try { info = await lic.info(); } catch { /* offline: use cached */ }
  if (!navigator.onLine) return toast('Connect to the internet to pay', 'err');
  if (!info || !info.plans) return toast('Could not load plans. Check your internet.', 'err');
  const plans = info.plans;
  const curPlan = lic.state.claims?.plan || lic.state.shop?.plan || 'starter';
  const st = { plan: plans[curPlan] ? curPlan : Object.keys(plans)[0], months: 1, method: 'ecocash' };
  const price = () => {
    const charged = st.months === 12 ? info.yearlyMonthsCharged || 10 : st.months;
    return Math.round(plans[st.plan].price * charged * 100) / 100;
  };
  const m = modal('<div id="payf"></div>', { wide: true });
  const box = $('#payf', m.el);
  const draw = () => {
    box.innerHTML = `<div class="modal-head"><h3>Pay for Tengesa POS</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
      <div class="modal-body">
        ${info.payments?.simulated ? '<div class="warn-box">Demo mode: no real money is charged.</div>' : ''}
        <div class="plans">${Object.entries(plans).map(([k, p]) => `<button class="plan ${k === st.plan ? 'on' : ''}" data-plan="${k}">
          <b>${esc(p.name)}</b><span class="plan-price">$${p.price}<small>/month</small></span><span class="muted small">${esc(p.desc || '')}</span></button>`).join('')}</div>
        <div class="field-label">How long?</div>
        <div class="seg">${[1, 3, 6, 12].map((n) => `<button class="${n === st.months ? 'on' : ''}" data-m="${n}">${n === 12 ? '12 months <i data-i="gift"></i>' : n + ' month' + (n > 1 ? 's' : '')}</button>`).join('')}</div>
        ${st.months === 12 ? `<p class="green small">Pay ${info.yearlyMonthsCharged || 10} months, get 12!</p>` : ''}
        <div class="field-label">Pay with</div>
        <div class="seg wrap">${[['ecocash', 'EcoCash'], ['onemoney', 'OneMoney'], ['innbucks', 'InnBucks'], ['web', 'Visa / Mastercard / ZimSwitch']].map(([k, v]) => `<button class="${k === st.method ? 'on' : ''}" data-meth="${k}">${v}</button>`).join('')}</div>
        ${st.method !== 'web' ? `<label class="form">Mobile number<input class="input big" id="pay-phone" type="tel" inputmode="tel" placeholder="0771234567" value="${esc(st.phone || '')}"></label>` : '<p class="muted small">You will be taken to the secure Paynow page to pay by card.</p>'}
        <div class="pay-total">Total: <b>US$${price().toFixed(2)}</b></div>
        <div id="pay-status"></div>
      </div>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary big" id="pay-go">Pay US$${price().toFixed(2)}</button></div>`;
    $('[data-close]', box).onclick = m.close;
    $$('[data-close]', box).forEach((b) => b.onclick = m.close);
    $$('[data-plan]', box).forEach((b) => b.onclick = () => { st.plan = b.dataset.plan; draw(); });
    $$('[data-m]', box).forEach((b) => b.onclick = () => { st.months = Number(b.dataset.m); draw(); });
    $$('[data-meth]', box).forEach((b) => b.onclick = () => { st.phone = $('#pay-phone', box)?.value; st.method = b.dataset.meth; draw(); });
    $('#pay-go', box).onclick = start;
  };
  async function start() {
    const btn = $('#pay-go', box);
    const status = $('#pay-status', box);
    const phone = $('#pay-phone', box)?.value || '';
    btn.disabled = true;
    status.innerHTML = '<div class="info-box">Starting payment…</div>';
    try {
      const r = await lic.pay({ plan: st.plan, months: st.months, method: st.method, phone });
      if (r.redirectUrl) window.open(r.redirectUrl, '_blank');
      status.innerHTML = `<div class="info-box"><div class="spinner"></div> ${esc(r.instructions || (st.method === 'web' ? 'Complete payment in the Paynow window…' : 'Check your phone and enter your PIN to approve the payment…'))}
        ${r.innbucksCode ? `<div>InnBucks code: <b class="big-code">${esc(r.innbucksCode)}</b></div>` : ''}</div>`;
      const t0 = Date.now();
      while (Date.now() - t0 < 5 * 60000 && box.isConnected) {
        await new Promise((res) => setTimeout(res, 4000));
        const s = await lic.payStatus(r.paymentId).catch(() => null);
        if (!s) continue;
        if (s.status === 'paid') {
          toast('Payment received. Thank you! Your subscription is active.');
          if (!box.isConnected) { done && done(); return; }
          status.innerHTML = '<div class="ok-box"><i data-i="circle-check"></i>Payment received. Thank you! Your subscription is active.</div>';
          btn.textContent = 'Done';
          btn.disabled = false;
          btn.onclick = () => { m.close(); done && done(); };
          return;
        }
        if (s.status === 'failed') throw new Error(`Payment ${s.error || 'failed'}. Please try again.`);
      }
      if (box.isConnected) throw new Error('We have not received confirmation yet. If money left your account it will be applied automatically within a few minutes.');
    } catch (e) {
      if (!box.isConnected) return;
      status.innerHTML = `<div class="warn-box">${esc(e.message)}</div>`;
      btn.disabled = false;
    }
  }
  draw();
}

// ------------------------------------------------------------------ DATA
async function data(el) {
  const last = await db.kvGet('lastBackup');
  el.innerHTML = `<div class="narrow">
    <div class="card">
      <h3>Backup</h3>
      <p class="muted">Download a backup every week and keep it safe.</p>
      <p class="${!last || Date.now() - last > 7 * DAY ? 'red' : 'green'} small">Last backup: ${last ? fmtDateTime(last) : 'never'}</p>
      <div class="btn-row"><button class="btn primary" id="d-backup"><i data-i="download"></i>Download backup</button><button class="btn" id="d-share">Share backup…</button></div>
    </div>
    <div class="card">
      <h3>Restore</h3>
      <p class="muted">Replaces the data on every till.</p>
      <button class="btn" id="d-restore"><i data-i="upload"></i>Restore from file</button>
      <input type="file" id="d-file" accept=".json,application/json" hidden>
    </div>
    <div class="card danger-zone">
      <h3>Start fresh</h3>
      <p class="muted">Deletes products, sales, stock and customers on every till. Staff and settings stay.</p>
      <button class="btn danger" id="d-wipe">Delete all shop data</button>
    </div>
  </div>`;
  $('#d-backup', el).onclick = async () => { await doBackup(); data(el); };
  $('#d-share', el).onclick = async () => {
    const dump = await db.exportAll();
    const file = new File([JSON.stringify(dump)], backupName(), { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Tengesa POS backup' }); await db.kvSet('lastBackup', Date.now()); data(el); } catch { /* cancelled */ }
    } else { await doBackup(); data(el); }
  };
  $('#d-restore', el).onclick = () => $('#d-file', el).click();
  $('#d-file', el).onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const dump = JSON.parse(await f.text());
      if (!dump || dump.app !== 'tengesa-pos' || !dump.data) throw new Error('This is not a Tengesa backup file.');
      const linked = await sync.linked();
      if (linked && !navigator.onLine) return toast('Connect to the internet so all your tills get the backup', 'err');
      const n = (s) => (dump.data[s] || []).length;
      if (!(await confirmBox(`Restore the backup from ${dump.exportedAt ? fmtDateTime(dump.exportedAt) : 'this file'}?\n\n${n('products')} products, ${n('sales')} sales, ${n('customers')} customers, ${n('users')} staff.\n\nEverything on ${linked ? 'ALL tills of this shop' : 'this device'} will be replaced.`, { danger: true, ok: 'Restore' }))) return;
      if (linked) await sync.restoreShop(dump); else await db.importAll(dump);
      toast('Restored. Reloading…');
      setTimeout(() => location.reload(), 800);
    } catch (err) { toast(err.message || 'Could not read that file', 'err'); }
  };
  $('#d-wipe', el).onclick = async () => {
    if (isVatShop() || (await fiscalState()).on) return toast('VAT records must be kept, so this is turned off for VAT-registered shops.', 'err');
    const t = await promptBox('Type DELETE to erase all shop data on this device');
    if (t !== 'DELETE') return;
    if (!navigator.onLine) return toast('Connect to the internet so all your tills are cleared together', 'err');
    await doBackup();
    try { await sync.resetShop(); } catch (e) { return toast(e.message, 'err'); }
    toast('Data erased on all tills (a backup was downloaded first)');
    setTimeout(() => location.reload(), 1200);
  };
}
const backupName = () => `tengesa-backup-${(S.settings.bizName || 'shop').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${isoDay(Date.now())}.json`;
export async function doBackup() {
  const dump = await db.exportAll();
  download(backupName(), JSON.stringify(dump));
  await db.kvSet('lastBackup', Date.now());
  toast('Backup downloaded');
}
export { money };
