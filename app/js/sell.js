import * as db from './db.js';
import {
  S, newCart, cartTotals, lineTotal, money, moneyIn, moneyAll, convert, toBase, curs, cur, baseCur,
  productById, customerById, can, categories, catColor, isLow,
} from './state.js';
import { fiscalise } from './fiscal.js';
import { printerConfig, openDrawer } from './printer.js';
import { $, $$, esc, uid, toast, modal, confirmBox, promptBox, toCents, fmtNum, fmtTime, safeImg } from './util.js';
import { PAYMENT_METHODS } from './templates.js';
import { receiptHTML, printReceipt, whatsappReceipt, qtyStr } from './receipt.js';
import { pickCustomer } from './customers.js';
import { approve, noteApproval } from './approve.js';
import { quoteFromCart, markQuoteSold } from './quotes.js';

let root;
const NOTES = { USD: [1, 2, 5, 10, 20, 50, 100], ZiG: [10, 20, 50, 100, 200, 500], ZAR: [10, 20, 50, 100, 200] };
// The amounts a customer is likely to hand over: the due amount rounded up to each note, e.g. $7.40 -> $8, $10, $20, $50.
function quickCash(dueCents, code) {
  const notes = NOTES[code] || NOTES.USD, due = dueCents / 100, out = new Set();
  for (const n of notes) { const v = Math.ceil(due / n - 1e-9) * n; if (v > due + 1e-9) out.add(v); }
  return [...out].sort((a, b) => a - b).slice(0, 5);
}

export function renderSell(el) {
  root = el;
  el.innerHTML = `
  <div class="sell ${S.sell.showCart ? 'show-cart' : ''}">
    <section class="catalog ${S.sell.mode === 'keypad' ? 'kp-mode' : ''}">
      <div class="search-row">
        <div class="mode-seg" role="tablist"><button class="${S.sell.mode !== 'keypad' ? 'on' : ''}" data-mode="items">Items</button><button class="${S.sell.mode === 'keypad' ? 'on' : ''}" data-mode="keypad">Keypad</button></div>
        ${S.sell.mode === 'keypad' ? '' : `<input id="sell-q" class="input search" placeholder="Search or scan" autocomplete="off" value="${esc(S.sell.q)}">`}
      </div>
      ${S.sell.mode === 'keypad' ? '<div class="keypad" id="keypad"></div>' : '<div class="chips" id="cat-chips"></div><div class="grid" id="prod-grid"></div>'}
    </section>
    <aside class="cart" id="cart"></aside>
    <button class="cart-fab" id="cart-fab"></button>
  </div>`;
  $$('[data-mode]', el).forEach((b) => b.onclick = () => { S.sell.mode = b.dataset.mode; try { localStorage.setItem('tengesa-sellmode', S.sell.mode); } catch { /* private mode */ } renderSell(root); });
  $('#cart-fab', el).onclick = () => { S.sell.showCart = true; renderSell(root); };
  drawCart();
  if (S.sell.mode === 'keypad') { drawKeypad(); return; }
  const q = $('#sell-q', el);
  q.addEventListener('input', () => { S.sell.q = q.value; drawGrid(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); scanOrPick(q.value.trim()); }
  });
  drawChips(); drawGrid();
  if (matchMedia('(min-width: 900px)').matches) q.focus();
}

// ---------------------------------------------------------------- KEYPAD
// Type an amount (in cents, like a calculator: 1 2 5 = $1.25) and add it to the sale.
const kp = { cents: 0, note: '' };
function drawKeypad() {
  const box = $('#keypad', root);
  if (!box) return;
  const c = baseCur();
  box.innerHTML = `
    <div class="kp-display ${kp.cents ? '' : 'zero'}"><span class="kp-amt">${esc(c.symbol)}${(kp.cents / 100).toFixed(2)}</span></div>
    <input class="kp-note" id="kp-note" placeholder="Add a note" maxlength="60" value="${esc(kp.note)}">
    <div class="kp-keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => `<button class="kp-key ${k === 'C' || k === '⌫' ? 'fn' : ''}" data-kp="${k}" ${k === '⌫' ? 'aria-label="Delete"' : ''}>${k === '⌫' ? '<i data-i="delete"></i>' : k}</button>`).join('')}</div>
    <button class="btn primary kp-add" id="kp-add" ${kp.cents ? '' : 'disabled'}><i data-i="plus"></i>Add ${esc(c.symbol)}${(kp.cents / 100).toFixed(2)}</button>`;
  $$('[data-kp]', box).forEach((b) => b.onclick = () => kpPress(b.dataset.kp));
  $('#kp-note', box).oninput = (e) => { kp.note = e.target.value; };
  $('#kp-note', box).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); kpAdd(); } };
  $('#kp-add', box).onclick = kpAdd;
}
function kpPress(k) {
  if (k === 'C') kp.cents = 0;
  else if (k === '⌫') kp.cents = Math.floor(kp.cents / 10);
  else if (kp.cents < 1e9) kp.cents = kp.cents * 10 + Number(k);
  const amt = $('.kp-amt', root), add = $('#kp-add', root), disp = $('.kp-display', root);
  if (!amt) return drawKeypad();
  const s = baseCur().symbol + (kp.cents / 100).toFixed(2);
  amt.textContent = s; disp.classList.toggle('zero', !kp.cents);
  add.disabled = !kp.cents; add.lastChild.textContent = 'Add ' + s;
}
function kpAdd() {
  if (!kp.cents) return;
  S.cart.lines.push({ key: uid(), pid: null, name: kp.note.trim() || 'Custom amount', price: kp.cents, cost: 0, qty: 1, unit: 'each', disc: 0 });
  kp.cents = 0; kp.note = '';
  if (navigator.vibrate) navigator.vibrate(15);
  drawKeypad(); drawCart(S.cart.lines.at(-1).key);
}

// Barcode scanners type fast and press Enter. Exact barcode/code match adds straight to cart.
// Type "3*BAK-001" (or "3x…") to add three at once.
export function findByCode(code) {
  const lc = String(code || '').trim().toLowerCase();
  if (!lc) return null;
  return S.products.find((p) => p.active !== false && ((p.barcode && p.barcode.toLowerCase() === lc) || (p.code && p.code.toLowerCase() === lc))) || null;
}
function scanOrPick(input) {
  if (!input) return;
  const mult = input.match(/^(\d+(?:\.\d+)?)\s*[*xX]\s*(.+)$/);
  const qty = mult ? parseFloat(mult[1]) : 1;
  const code = mult ? mult[2].trim() : input;
  const exact = findByCode(code);
  const list = mult ? [] : filtered();
  const p = exact || (list.length === 1 ? list[0] : null);
  if (p && qty > 0) {
    addToCart(p, qty);
    S.sell.q = '';
    $('#sell-q', root).value = '';
    drawGrid();
  } else toast(`No product for "${code}"`, 'err');
}

const initials = (name) => {
  const w = String(name).replace(/\(.*?\)/g, ' ').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return ((w[0] || '?')[0] + (w[1] && /[A-Za-z]/.test(w[1][0]) ? w[1][0] : '')).toUpperCase();
};
function filtered() {
  const q = S.sell.q.toLowerCase().trim();
  return S.products.filter((p) => p.active !== false
    && (S.sell.cat === 'All' || (p.category || 'General') === S.sell.cat)
    && (!q || p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q) || (p.code || '').toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q)));
}

function drawChips() {
  const cats = ['All', ...categories()];
  $('#cat-chips', root).innerHTML = cats.map((c) => `<button class="chip ${c === S.sell.cat ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  $$('#cat-chips .chip', root).forEach((b) => b.onclick = () => { S.sell.cat = b.dataset.cat; drawChips(); drawGrid(); });
}

function drawGrid() {
  const list = filtered();
  const grid = $('#prod-grid', root);
  if (!S.products.length) {
    grid.innerHTML = `<div class="empty">No products yet.<br>${can('products') ? '<a href="#products">Add your products</a> or use “+ Quick item” to sell anything.' : 'Use “+ Quick item” to sell.'}</div>`;
    return;
  }
  if (!list.length) { grid.innerHTML = '<div class="empty">Nothing matches your search.</div>'; return; }
  grid.innerHTML = list.slice(0, 300).map((p) => {
    const out = p.trackStock && p.stock <= 0;
    const img = safeImg(p.img);
    return `<button class="tile ${out ? 'out' : ''} ${img ? 'has-img' : ''}" data-id="${p.id}" style="--tile:${catColor(p.category || 'General')}">
      ${img ? `<span class="tile-img"><img src="${img}" alt="" loading="lazy"></span>` : ''}
      <span class="tile-top">${img ? '<span></span>' : `<span class="tile-ava">${esc(initials(p.name))}</span>`}
      ${p.trackStock ? `<span class="tile-stock ${out ? 'bad' : isLow(p) ? 'warn' : ''}">${out ? 'Out' : qtyStr(p.stock) + ' left'}</span>` : ''}</span>
      <span class="tile-name">${esc(p.name)}</span>
      ${p.code && S.settings.showCodes !== false ? `<span class="tile-code">${esc(p.code)}</span>` : ''}
      <span class="tile-price">${money(p.price)}${p.unit && p.unit !== 'each' ? `<small>/${esc(p.unit)}</small>` : ''}</span>
    </button>`;
  }).join('');
  $$('.tile', grid).forEach((b) => b.onclick = () => {
    const p = productById(b.dataset.id);
    b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    if (p.unit && ['kg', 'metre', 'litre', 'g'].includes(p.unit)) {
      promptBox(`Quantity of ${p.name} (${p.unit})`, { type: 'number', value: '1', ok: 'Add' }).then((v) => {
        const qn = parseFloat(v);
        if (qn > 0) addToCart(p, qn);
      });
    } else addToCart(p);
  });
}

export function addToCart(p, qty = 1) {
  if (p.trackStock && !S.settings.allowNegativeStock) {
    const inCart = S.cart.lines.filter((l) => l.pid === p.id).reduce((a, l) => a + l.qty, 0);
    if (inCart + qty > p.stock) { toast(`Only ${qtyStr(p.stock)} ${p.name} in stock`, 'err'); return; }
  }
  const line = S.cart.lines.find((l) => l.pid === p.id && !l.disc && l.price === p.price);
  if (line) line.qty = Math.round((line.qty + qty) * 1000) / 1000;
  else S.cart.lines.push({ key: uid(), pid: p.id, name: p.name, price: p.price, cost: p.cost || 0, qty, unit: p.unit || 'each', disc: 0, vat: p.vat || 'std' });
  if (navigator.vibrate) navigator.vibrate(15);
  drawCart(p.id);
}


function drawCart(flashPid) {
  const t = cartTotals();
  const c = customerById(S.cart.customerId);
  const fab = $('#cart-fab', root);
  fab.innerHTML = S.cart.lines.length ? `<span class="fab-count">${qtyStr(Math.round(t.items * 1000) / 1000)}</span><span>View sale</span><b>${money(t.total)}</b><i data-i="arrow-right"></i>` : '<i data-i="shopping-cart"></i><span>No items yet</span>';
  if (flashPid) { fab.classList.remove('bump'); void fab.offsetWidth; fab.classList.add('bump'); }
  fab.classList.toggle('has', S.cart.lines.length > 0);
  $('#cart', root).innerHTML = `
    <div class="cart-head">
      <button class="btn ghost back-btn" id="cart-back"><i data-i="arrow-left"></i>Products</button>
      <button class="btn small ${c ? 'on' : ''}" id="cart-cust"><i data-i="user-round"></i>${c ? esc(c.name) : 'Add customer'}</button>
      <button class="btn small" id="cart-held" title="Parked sales">Held (${S.held.length})</button>
    </div>
    <div class="cart-lines">
      ${S.cart.lines.length ? S.cart.lines.map((l) => `
        <div class="line ${(l.pid && l.pid === flashPid) || l.key === flashPid ? 'flash' : ''}" data-key="${l.key}">
          <div class="line-main" data-edit>
            <div class="line-name">${esc(l.name)}</div>
            <div class="line-sub">${money(l.price)}${l.unit !== 'each' ? '/' + esc(l.unit) : ''}${l.disc ? ` · <span class="green">-${money(l.disc)}</span>` : ''}</div>
          </div>
          <div class="qty">
            <button data-dec>−</button><span data-qty>${qtyStr(l.qty)}</span><button data-inc>+</button>
          </div>
          <div class="line-total">${money(lineTotal(l))}</div>
        </div>`).join('') : `<div class="cart-empty"><div class="ce-ico"><i data-i="shopping-cart"></i></div><b>No items yet</b></div>`}
    </div>
    <div class="cart-foot">
      <div class="tot-row"><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
      ${t.discount ? `<div class="tot-row green"><span>Discount</span><span>-${money(t.discount)}</span></div>` : ''}
      ${t.tax ? `<div class="tot-row muted"><span>VAT ${S.settings.taxRate}%${S.settings.taxInclusive ? ' incl.' : ''}</span><span>${money(t.tax)}</span></div>` : ''}
      <div class="tot-row total"><span>Total</span><span>${money(t.total)}</span></div>
      ${curs().length > 1 ? `<div class="alt-tot">${curs().slice(1).map((x) => money(t.total, x.code)).join(' · ')}</div>` : ''}
      <div class="cart-actions">
        <button class="btn" id="cart-disc" ${S.cart.lines.length ? '' : 'disabled'}>${can('discount') ? '' : '<i data-i="lock-keyhole"></i>'}% Discount</button>
        <button class="btn" id="cart-hold" ${S.cart.lines.length ? '' : 'disabled'}>Hold</button>
        <button class="btn" id="cart-quote" ${S.cart.lines.length ? '' : 'disabled'} title="Make a quotation from these items"><i data-i="file-text"></i>Quote</button>
        <button class="btn danger-ghost" id="cart-clear" ${S.cart.lines.length ? '' : 'disabled'}><i data-i="x"></i>Clear</button>
      </div>
      <button class="btn go pay-btn" id="cart-pay" ${S.cart.lines.length ? '' : 'disabled'}><span>Charge</span><b class="pay-amt">${money(t.total)}</b></button>
    </div>`;
  const cart = $('#cart', root);
  $('#cart-back', cart).onclick = () => { S.sell.showCart = false; renderSell(root); };
  $('#cart-cust', cart).onclick = async () => {
    const id = await pickCustomer(S.cart.customerId);
    if (id !== undefined) { S.cart.customerId = id; drawCart(); }
  };
  $('#cart-held', cart).onclick = showHeld;
  $('#cart-disc', cart).onclick = async () => { const by = await approve('discount', 'Give a discount'); if (by) cartDiscount(by); };
  $('#cart-hold', cart).onclick = holdSale;
  $('#cart-quote', cart).onclick = () => quoteFromCart(() => { if (root && root.isConnected) renderSell(root); });
  $('#cart-clear', cart).onclick = async () => {
    if (!(await confirmBox('Cancel this whole sale?', { ok: 'Cancel sale', danger: true }))) return;
    if (!(await approve('voidItems', 'Cancel a sale'))) return;
    S.cart = newCart(); drawCart();
  };
  $('#cart-pay', cart).onclick = () => checkout();
  $$('.line', cart).forEach((row) => {
    const l = S.cart.lines.find((x) => x.key === row.dataset.key);
    $('[data-inc]', row).onclick = () => { const p = productById(l.pid); if (p) addToCart(p); else { l.qty++; drawCart(); } };
    $('[data-dec]', row).onclick = async () => {
      const by = await approve('voidItems', 'Remove items from a sale');
      if (!by) return;
      noteApproval(S.cart, by, `Removed ${l.name}`);
      l.qty = Math.round((l.qty - 1) * 1000) / 1000;
      if (l.qty <= 0) S.cart.lines = S.cart.lines.filter((x) => x !== l);
      drawCart();
    };
    $('[data-qty]', row).onclick = () => editLine(l);
    $('[data-edit]', row).onclick = () => editLine(l);
  });
}

function editLine(l, unlockedBy = null) {
  const priceEdit = can('editPrice') || !!unlockedBy;
  const discEdit = can('discount') || !!unlockedBy;
  const locked = !priceEdit || !discEdit;
  const m = modal(`<div class="modal-head"><h3>${esc(l.name)}</h3></div>
    <form class="modal-body form">
      <label>Quantity${l.unit !== 'each' ? ` (${esc(l.unit)})` : ''}<input class="input big" name="qty" type="number" step="any" min="0" value="${l.qty}" inputmode="decimal" autofocus></label>
      <div class="row">
        <label class="grow">Unit price<input class="input" name="price" type="number" step="0.01" min="0" value="${(l.price / 100).toFixed(2)}" ${priceEdit ? '' : 'disabled'}></label>
        <label class="grow">Line discount<input class="input" name="disc" type="number" step="0.01" min="0" value="${l.disc ? (l.disc / 100).toFixed(2) : ''}" placeholder="0.00" ${discEdit ? '' : 'disabled'}></label>
      </div>
      ${locked ? '<button type="button" class="btn small" data-unlock><i data-i="lock-keyhole"></i>Manager: unlock price & discount</button>' : ''}
      ${unlockedBy && unlockedBy.id !== S.user.id ? `<div class="ok-box small">Unlocked by ${esc(unlockedBy.name)}</div>` : ''}
    </form>
    <div class="modal-foot"><button class="btn danger-ghost" data-del>Remove</button><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`);
  const f = $('form', m.el);
  const save = async (e) => {
    e && e.preventDefault();
    const qty = parseFloat(f.qty.value);
    const newQty = qty > 0 ? Math.round(qty * 1000) / 1000 : 0;
    if (newQty < l.qty) {
      const by = await approve('voidItems', 'Remove items from a sale');
      if (!by) return;
      noteApproval(S.cart, by, `Reduced ${l.name}`);
    }
    if (!newQty) { S.cart.lines = S.cart.lines.filter((x) => x !== l); }
    else {
      const oldPrice = l.price, oldDisc = l.disc || 0;
      l.qty = newQty;
      if (priceEdit) l.price = toCents(f.price.value);
      if (discEdit) l.disc = Math.min(toCents(f.disc.value), Math.round(l.qty * l.price));
      if (unlockedBy && l.price !== oldPrice) noteApproval(S.cart, unlockedBy, `Price of ${l.name} ${money(oldPrice)} → ${money(l.price)}`);
      if (unlockedBy && (l.disc || 0) !== oldDisc && l.disc) noteApproval(S.cart, unlockedBy, `Discount ${money(l.disc)} on ${l.name}`);
    }
    m.close(); drawCart();
  };
  f.onsubmit = save;
  $('[data-ok]', m.el).onclick = save;
  const un = $('[data-unlock]', m.el);
  if (un) un.onclick = async () => {
    const need = [!priceEdit && 'editPrice', !discEdit && 'discount'].filter(Boolean);
    const by = await approve(need, 'Change price or give a discount');
    if (by) { m.close(); editLine(l, by); }
  };
  $('[data-del]', m.el).onclick = async () => {
    const by = await approve('voidItems', 'Remove items from a sale');
    if (!by) return;
    noteApproval(S.cart, by, `Removed ${l.name}`);
    S.cart.lines = S.cart.lines.filter((x) => x !== l); m.close(); drawCart();
  };
}

function cartDiscount(by) {
  const t = cartTotals();
  const m = modal(`<div class="modal-head"><h3>Discount on whole sale</h3></div>
    <form class="modal-body form">
      <div class="row">
        <label class="grow">Amount (${esc(baseCur().code)})<input class="input big" name="amt" type="number" step="0.01" min="0" value="${S.cart.discount ? (S.cart.discount / 100).toFixed(2) : ''}" autofocus></label>
        <label class="grow">or Percent %<input class="input big" name="pct" type="number" step="0.1" min="0" max="100"></label>
      </div>
      <p class="muted">Subtotal: ${money(t.subtotal)}</p>
    </form>
    <div class="modal-foot"><button class="btn" data-rm>Remove discount</button><span class="spacer"></span><button class="btn primary" data-ok>Apply</button></div>`);
  const f = $('form', m.el);
  const go = (e) => {
    e && e.preventDefault();
    const pct = parseFloat(f.pct.value);
    S.cart.discount = pct > 0 ? Math.round(t.subtotal * Math.min(pct, 100) / 100) : toCents(f.amt.value);
    if (S.cart.discount) noteApproval(S.cart, by, `Discount ${money(Math.min(S.cart.discount, t.subtotal))} on sale`);
    m.close(); drawCart();
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
  $('[data-rm]', m.el).onclick = () => { S.cart.discount = 0; m.close(); drawCart(); };
}

async function holdSale() {
  const c = customerById(S.cart.customerId);
  const label = await promptBox('Name this held sale', { value: c ? c.name : `Sale ${fmtTime(Date.now())}`, ok: 'Hold' });
  if (label === null) return;
  const h = { id: uid('h'), ts: Date.now(), label: label || 'Held sale', cart: S.cart, userName: S.user.name };
  await db.put('held', h);
  S.held.push(h);
  S.cart = newCart();
  toast('Sale parked. Resume it from “Held”.');
  drawCart();
}

function showHeld() {
  if (!S.held.length) return toast('No held sales');
  const m = modal(`<div class="modal-head"><h3>Held sales</h3></div>
    <div class="modal-body list">${S.held.map((h) => `
      <div class="list-row">
        <div class="grow"><b>${esc(h.label)}</b><div class="muted small">${fmtTime(h.ts)} · ${h.cart.lines.length} lines · ${money(cartTotals(h.cart).total)} · ${esc(h.userName)}</div></div>
        <button class="btn small primary" data-resume="${h.id}">Resume</button>
        <button class="btn small danger-ghost" data-drop="${h.id}"><i data-i="x"></i></button>
      </div>`).join('')}</div>
    <div class="modal-foot"><button class="btn" data-close>Close</button></div>`);
  $$('[data-resume]', m.el).forEach((b) => b.onclick = async () => {
    if (S.cart.lines.length && !(await confirmBox('Replace the current sale with the held one? (Hold the current sale first if you need it.)'))) return;
    const h = S.held.find((x) => x.id === b.dataset.resume);
    S.cart = h.cart;
    S.held = S.held.filter((x) => x !== h);
    await db.del('held', h.id);
    m.close(); drawCart();
  });
  $$('[data-drop]', m.el).forEach((b) => b.onclick = async () => {
    if (!(await confirmBox('Delete this held sale?', { danger: true, ok: 'Delete' }))) return;
    if (!(await approve('voidItems', 'Delete a held sale'))) return;
    S.held = S.held.filter((x) => x.id !== b.dataset.drop);
    await db.del('held', b.dataset.drop);
    m.close(); drawCart();
  });
}

// ----------------------------------------------------------------- CHECKOUT
export function checkout() {
  const t = cartTotals();
  if (!S.cart.lines.length) return;
  const st = { payments: [], currency: baseCur().code, method: 'cash', changeCur: baseCur().code, changeToCredit: false };
  const m = modal('<div id="co"></div>', { wide: true });
  const box = $('#co', m.el);

  const paidBase = () => st.payments.reduce((a, p) => a + p.base, 0);
  const remaining = () => t.total - paidBase();

  function addPayment(curCents) {
    const cust = customerById(S.cart.customerId);
    if (!(curCents > 0)) return toast('Enter an amount', 'err');
    if ((st.method === 'account' || st.method === 'storecredit') && !cust) return toast('Pick the customer first', 'err');
    let base = toBase(curCents, st.currency);
    if (st.method === 'storecredit') {
      const avail = Math.max(0, -cust.balance) - st.payments.filter((p) => p.method === 'storecredit').reduce((a, p) => a + p.base, 0);
      if (base > avail) return toast(`Customer only has ${money(avail)} store credit`, 'err');
    }
    if (st.method === 'account' && cust.limit) {
      const already = st.payments.filter((p) => p.method === 'account').reduce((a, p) => a + p.base, 0);
      const room = cust.limit - Math.max(0, cust.balance || 0) - already;
      if (Math.min(base, remaining()) > room) return toast(`Over credit limit. ${cust.name} can take ${money(Math.max(0, room))} more on account.`, 'err');
    }
    if (st.method !== 'cash' && base > remaining()) { // only cash can be more than what's owed
      base = remaining();
      curCents = convert(base, st.currency);
    }
    if (base <= 0) return;
    st.payments.push({ method: st.method, currency: st.currency, amount: curCents, base });
    if (st.method === 'cash') st.changeCur = st.currency;
    // One tap is enough: if this payment settles the sale, finish it. With a customer
    // attached we wait, so change can still be kept as store credit.
    if (remaining() <= 0 && !cust && S.settings.fastCheckout !== false) return finish();
    draw();
  }
  async function finish() {
    if (st.busy) return;
    st.busy = true;
    try {
      const sale = await completeSale(t, st);
      m.close();
      showReceipt(sale, true);
    } catch (e) { st.busy = false; toast(e.message, 'err'); draw(); }
  }

  function draw() {
    const rem = remaining();
    const done = rem <= 0;
    const change = Math.max(0, -rem);
    const cust = customerById(S.cart.customerId);
    const c = cur(st.currency);
    box.innerHTML = `
      <div class="modal-head"><h3>Take payment</h3><button class="btn ghost" data-x><i data-i="x"></i></button></div>
      <div class="co">
        <div class="co-left">
          <div class="co-due ${done ? 'done' : ''}">
            <div class="muted">${done ? (change ? 'Change due' : 'Fully paid') : 'Still to pay'}</div>
            <div class="co-amt">${done ? moneyIn(convert(change, st.changeCur), st.changeCur) : money(rem, st.currency)}</div>
            <div class="muted small">${done ? '' : curs().filter((x) => x.code !== st.currency).map((x) => money(rem, x.code)).join(' · ')}</div>
          </div>
          ${!done ? `
          <div class="seg">${curs().map((x) => `<button class="${x.code === st.currency ? 'on' : ''}" data-cur="${x.code}">${esc(x.code)}</button>`).join('')}</div>
          <div class="methods">${PAYMENT_METHODS.filter((pm) => pm.id !== 'storecredit' || (cust && cust.balance < 0)).map((pm) => `
            <button class="method ${pm.id === st.method ? 'on' : ''}" data-method="${pm.id}"><span>${pm.icon}</span>${pm.id === 'account' && !can('credit') && !st.creditBy ? '<i data-i="lock-keyhole"></i>' : ''}${esc(pm.label)}</button>`).join('')}</div>
          ${(st.method === 'account' || st.method === 'storecredit') && !cust ? `<div class="warn-box">Choose a customer for ${st.method === 'account' ? 'credit sales' : 'store credit'}. <button class="btn small" data-cust>Pick customer</button></div>` : ''}
          ${st.method === 'cash' ? `<div class="notes">
            <button class="note exact" data-exact>Exact</button>
            ${quickCash(convert(rem, st.currency), c.code).map((n) => `<button class="note" data-note="${n}">${esc(c.symbol)}${n % 1 ? n.toFixed(2) : n}</button>`).join('')}
          </div>` : ''}
          <form class="pay-input" data-form>
            <input class="input big" name="amt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Amount in ${esc(c.code)}" value="${(convert(rem, st.currency) / 100).toFixed(2)}">
            <button class="btn primary">${st.payments.length || st.method === 'account' || st.method === 'storecredit' ? 'Add' : 'Charge'} ${esc(PAYMENT_METHODS.find((x) => x.id === st.method).label)}</button>
          </form>` : `
          ${change ? `
            <div class="field-label">Give change in</div>
            <div class="seg">${curs().map((x) => `<button class="${x.code === st.changeCur ? 'on' : ''}" data-ccur="${x.code}">${money(change, x.code)}</button>`).join('')}</div>
            <label class="check big-check"><input type="checkbox" data-credit ${st.changeToCredit ? 'checked' : ''}> <span>No small change? Keep <b>${money(change)}</b> as store credit for ${cust ? esc(cust.name) : 'the customer'}</span></label>
            ${st.changeToCredit && !cust ? '<div class="warn-box">Pick the customer to keep change as credit. <button class="btn small" data-cust>Pick customer</button></div>' : ''}
          ` : ''}`}
        </div>
        <div class="co-right">
          <div class="co-total"><span>Total</span><b>${money(t.total)}</b></div>
          ${curs().length > 1 ? `<div class="muted small r">${curs().slice(1).map((x) => money(t.total, x.code)).join(' · ')}</div>` : ''}
          <div class="co-pays">${st.payments.length ? st.payments.map((p, i) => `
            <div class="co-pay"><span>${esc(PAYMENT_METHODS.find((x) => x.id === p.method).label)}</span><b>${moneyIn(p.amount, p.currency)}</b><button class="btn ghost small" data-rm="${i}"><i data-i="x"></i></button></div>`).join('') : '<div class="muted small">No payments yet</div>'}</div>
          <div class="co-cust"><i data-i="user-round"></i>${cust ? `${esc(cust.name)}${cust.balance ? ` <span class="muted small">(${cust.balance > 0 ? 'owes ' + money(cust.balance) : 'credit ' + money(-cust.balance)})</span>` : ''}` : 'Walk-in customer'} <button class="btn small ghost" data-cust>${cust ? 'Change' : 'Add'}</button></div>
          <button class="btn go pay-btn" data-complete ${done && !(st.changeToCredit && !cust) ? '' : 'disabled'}><i data-i="check"></i>Complete sale</button>
        </div>
      </div>`;
    $('[data-x]', box).onclick = m.close;
    $$('[data-cur]', box).forEach((b) => b.onclick = () => { st.currency = b.dataset.cur; draw(); });
    $$('[data-ccur]', box).forEach((b) => b.onclick = () => { st.changeCur = b.dataset.ccur; draw(); });
    $$('[data-method]', box).forEach((b) => b.onclick = async () => {
      if (b.dataset.method === 'account' && !can('credit') && !st.creditBy) {
        const by = await approve('credit', 'Sell on credit');
        if (!by) return;
        st.creditBy = by;
        noteApproval(S.cart, by, 'Credit sale');
      }
      st.method = b.dataset.method;
      draw();
      if (st.method !== 'cash') { const inp = $('[name=amt]', box); if (inp) inp.select(); }
    });
    $$('[data-note]', box).forEach((b) => b.onclick = () => addPayment(Number(b.dataset.note) * 100));
    const ex = $('[data-exact]', box);
    if (ex) ex.onclick = () => addPayment(Math.max(1, convert(remaining(), st.currency)));
    const f = $('[data-form]', box);
    if (f) {
      f.onsubmit = (e) => { e.preventDefault(); addPayment(toCents(f.amt.value)); };
      setTimeout(() => { if (matchMedia('(min-width: 900px)').matches) f.amt.select(); }, 20);
    }
    $$('[data-rm]', box).forEach((b) => b.onclick = () => { st.payments.splice(Number(b.dataset.rm), 1); draw(); });
    $$('[data-cust]', box).forEach((b) => b.onclick = async () => {
      const id = await pickCustomer(S.cart.customerId);
      if (id !== undefined) { S.cart.customerId = id; draw(); drawCart(); }
    });
    const cr = $('[data-credit]', box);
    if (cr) cr.onchange = () => { st.changeToCredit = cr.checked; draw(); };
    const comp = $('[data-complete]', box);
    comp.onclick = () => { comp.disabled = true; finish(); };
  }
  draw();
}

async function nextReceiptNo() {
  const n = ((await db.kvGet('seq')) || 0) + 1;
  await db.kvSet('seq', n);
  const dev = ((await db.kvGet('device')) || 'D0').slice(1, 3);
  return `${dev}-${String(n).padStart(5, '0')}`;
}

async function completeSale(t, st) {
  const cust = customerById(S.cart.customerId);
  const changeBase = Math.max(0, -(t.total - st.payments.reduce((a, p) => a + p.base, 0)));
  const sale = {
    id: uid('s'), no: await nextReceiptNo(), ts: Date.now(), userId: S.user.id, userName: S.user.name,
    customerId: cust ? cust.id : null, customerName: cust ? cust.name : '',
    lines: S.cart.lines.map(({ key, ...l }) => l),
    subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total, payments: st.payments,
    vat: t.vat, vatRate: Number(S.settings.taxRate) || 0, vatIncl: !!S.settings.taxInclusive,
    buyer: cust && (cust.taxId || cust.vatNo || cust.address) ? { name: cust.name, taxId: cust.taxId || '', vatNo: cust.vatNo || '', address: cust.address || '' } : undefined,
    change: changeBase && !st.changeToCredit ? { currency: st.changeCur, amount: convert(changeBase, st.changeCur), base: changeBase } : null,
    changeToCredit: changeBase && st.changeToCredit ? changeBase : 0,
    status: 'done', note: S.cart.note || '', quoteId: S.cart.quoteId || undefined,
    approvals: (S.cart.approvals || []).map(({ action, by, ts }) => ({ action, by, ts })),
  };
  const fr = await fiscalise(sale, 'sale');
  if (fr) sale.fiscal = fr;
  const touched = [];
  const moves = [];
  for (const l of sale.lines) {
    const p = l.pid && productById(l.pid);
    if (p && p.trackStock) {
      p.stock = Math.round((p.stock - l.qty) * 1000) / 1000;
      touched.push(p);
      moves.push({ id: uid('m'), ts: sale.ts, productId: p.id, name: p.name, qty: -l.qty, type: 'sale', ref: sale.no, userName: S.user.name, after: p.stock });
    }
  }
  const ctx = [];
  if (cust) {
    const onAcc = st.payments.filter((p) => p.method === 'account').reduce((a, p) => a + p.base, 0);
    const usedCredit = st.payments.filter((p) => p.method === 'storecredit').reduce((a, p) => a + p.base, 0);
    if (onAcc) ctx.push({ type: 'sale', amount: onAcc, note: `Credit sale ${sale.no}` });
    if (usedCredit) ctx.push({ type: 'credit_used', amount: usedCredit, note: `Store credit used on ${sale.no}` });
    if (sale.changeToCredit) ctx.push({ type: 'change_credit', amount: -sale.changeToCredit, note: `Change kept on ${sale.no}` });
    for (const x of ctx) cust.balance = (cust.balance || 0) + x.amount;
  }
  await db.tx(['sales', 'products', 'stockMoves', 'customers', 'custTx'], (w) => {
    w.put('sales', sale);
    touched.forEach((p) => w.put('products', p, { local: true })); // stock travels as movements
    moves.forEach((mv) => w.put('stockMoves', mv));
    if (cust && ctx.length) {
      w.put('customers', cust, { local: true });
      ctx.forEach((x) => w.put('custTx', { id: uid('c'), customerId: cust.id, ts: sale.ts, ref: sale.no, userName: S.user.name, ...x }));
    }
  });
  if (sale.quoteId) await markQuoteSold(sale.quoteId, sale);
  S.cart = newCart();
  S.sell.showCart = false;
  if (root && root.isConnected) renderSell(root);
  return sale;
}

export function showReceipt(sale, fresh = false) {
  const cust = customerById(sale.customerId);
  const m = modal(`${fresh ? `<div class="success">
      <svg class="check-anim" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27.5l7.5 7.5L38 19.5"/></svg>
      <h3>${money(sale.total)}</h3><div class="muted">Paid · ${esc(sale.no)}</div></div>`
    : `<div class="modal-head"><h3>Receipt ${esc(sale.no)}</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>`}
    <div class="modal-body">
      ${fresh && sale.change ? `<div class="change-big"><span>Give change</span><b>${moneyIn(sale.change.amount, sale.change.currency)}</b></div>` : ''}
      ${fresh && sale.changeToCredit ? `<div class="change-big">Saved <b>${money(sale.changeToCredit)}</b> as credit for ${esc(sale.customerName)}</div>` : ''}
      ${fresh ? `<details class="rcpt"><summary>Show receipt</summary><div class="receipt-preview">${receiptHTML(sale)}</div></details>` : `<div class="receipt-preview">${receiptHTML(sale)}</div>`}
    </div>
    ${fresh ? `<div class="done-acts">
      <button class="done-act" data-print><i data-i="printer"></i>Print</button>
      <button class="done-act" data-wa><i data-i="message-circle"></i>WhatsApp</button>
      <button class="done-act" data-close><i data-i="x"></i>No receipt</button>
    </div>
    <div class="modal-foot"><button class="btn go big block" data-close autofocus>New sale <i data-i="arrow-right"></i></button></div>` : `<div class="modal-foot wrap">
      <button class="btn" data-print><i data-i="printer"></i>Print</button>
      <button class="btn wa" data-wa>WhatsApp</button>
      <span class="spacer"></span>
      <button class="btn" data-close>Close</button>
    </div>`}`, { wide: false, onClose: () => { const q = $('#sell-q'); if (q && matchMedia('(min-width: 900px)').matches) q.focus(); } });
  $('[data-print]', m.el).onclick = () => printReceipt(sale);
  $('[data-wa]', m.el).onclick = () => whatsappReceipt(sale, cust && cust.phone);
  if (fresh && S.settings.autoPrint) printReceipt(sale, { fresh: true });
  else if (fresh && printerConfig().drawer && sale.payments.some((p) => p.method === 'cash')) openDrawer().catch(() => {});
  return m;
}

// type-to-scan: any keystroke on the sell screen goes into the search box
export function sellKeyHandler(e) {
  if (S.view !== 'sell' || document.querySelector('.modal-wrap')) return;
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (e.key === 'F2' || (e.key === 'Enter' && e.ctrlKey)) { e.preventDefault(); checkout(); return; }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (S.sell.mode === 'keypad' && $('#keypad')) {
    if (/^\d$/.test(e.key)) { e.preventDefault(); kpPress(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); kpPress('⌫'); } else if (e.key === 'Escape') kpPress('C'); else if (e.key === 'Enter') { e.preventDefault(); kpAdd(); }
    return;
  }
  if (e.key.length === 1) { const q = $('#sell-q'); if (q) q.focus(); }
}
