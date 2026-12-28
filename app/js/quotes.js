// Quotations: price offers for a customer that are not sales yet. Made from the till's cart,
// printed on A4 (or saved as PDF), sent by WhatsApp, and turned into a sale when the customer agrees.
// Nothing here touches stock or money until the quote becomes a sale.
import * as db from './db.js';
import { S, newCart, cartTotals, lineTotal, money, curs, customerById, productById } from './state.js';
import { $, $$, esc, uid, toast, modal, confirmBox, fmtDate, whatsappLink, isoDay } from './util.js';
import { printHTML, qtyStr } from './receipt.js';
import { pickCustomer } from './customers.js';

const DAY = 86400000;
let qFilter = 'open';
let qSearch = '';

export const DEFAULT_QUOTE_TERMS = [
  'This quotation is valid until the date shown above.',
  'Prices may change after the validity date.',
  'Goods are subject to availability at the time of order.',
  'Full payment is required before goods are collected or delivered.',
].join('\n');

// ---------- status ----------
export function quoteStatus(q, t = Date.now()) {
  if (q.status === 'sold') return 'sold';
  if (q.status === 'cancelled') return 'cancelled';
  return q.validUntil < t ? 'expired' : 'open';
}
const STATUS = {
  open: ['Open', 'info'], expired: ['Expired', 'warn'], sold: ['Accepted (sold)', 'good'], cancelled: ['Cancelled', ''],
};
const statusTag = (q) => { const [l, c] = STATUS[quoteStatus(q)]; return `<span class="tag ${c}">${l}</span>`; };

async function nextQuoteNo() {
  const n = ((await db.kvGet('qseq')) || 0) + 1;
  await db.kvSet('qseq', n);
  const dev = ((await db.kvGet('device')) || 'D0').slice(1, 3);
  return `Q-${dev}-${String(n).padStart(4, '0')}`;
}

// ---------- make a quote from the till's cart ----------
export async function quoteFromCart(onSaved) {
  if (!S.cart.lines.length) return toast('Add items first', 'err');
  const c = customerById(S.cart.customerId);
  const days = Number(S.settings.quoteValidDays) || 7;
  let custId = c ? c.id : null;
  const m = modal(`<div class="modal-head"><h3><i data-i="file-text"></i>Make a quotation</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <form class="modal-body form">
      <p class="muted small" style="margin:0">A quotation is a price offer. It does <b>not</b> take stock or money. When the customer agrees, open it from <b>Quotes</b> and tap <b>Turn into sale</b>.</p>
      <div class="row"><label class="grow">Customer or company name *<input class="input" name="name" required value="${esc(c ? c.name : '')}" placeholder="e.g. Sable Press" autofocus></label>
        <label><span>&nbsp;</span><button type="button" class="btn" id="q-pick"><i data-i="users"></i>Pick a customer</button></label></div>
      <div class="row">
        <label class="grow">Contact person<input class="input" name="contact" placeholder="optional"></label>
        <label class="grow">Phone<input class="input" name="phone" type="tel" value="${esc(c ? c.phone || '' : '')}" placeholder="for WhatsApp"></label>
      </div>
      <div class="row">
        <label class="grow">Email<input class="input" name="email" type="email" placeholder="optional"></label>
        <label class="grow">Address<input class="input" name="address" placeholder="optional"></label>
      </div>
      <div class="row">
        <label>Valid for (days)<input class="input" name="days" type="number" min="1" max="365" value="${days}"></label>
        <label class="grow">Valid until<input class="input" name="until" type="date" value="${isoDay(Date.now() + days * DAY)}"></label>
      </div>
      <label>Note for the customer<textarea class="input" name="notes" rows="2" placeholder="e.g. Delivery to Bulawayo CBD included">${esc(S.cart.note || '')}</textarea></label>
    </form>
    <div class="modal-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok><i data-i="file-check"></i>Save quotation</button></div>`, { wide: true });
  const f = $('form', m.el);
  f.days.oninput = () => { const d = Math.max(1, Number(f.days.value) || 1); f.until.value = isoDay(Date.now() + d * DAY); };
  f.until.onchange = () => { const d = Math.round((new Date(f.until.value + 'T23:59:59').getTime() - Date.now()) / DAY); if (d > 0) f.days.value = d; };
  $('#q-pick', m.el).onclick = async () => {
    const id = await pickCustomer(custId);
    if (id === undefined) return;
    custId = id;
    const cc = customerById(id);
    if (cc) { f.name.value = cc.name; if (cc.phone) f.phone.value = cc.phone; }
  };
  const save = async (e) => {
    e && e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return toast('Enter who the quotation is for', 'err');
    const until = new Date((f.until.value || isoDay(Date.now() + days * DAY)) + 'T23:59:59').getTime();
    if (!(until > Date.now())) return toast('Valid-until must be in the future', 'err');
    const t = cartTotals();
    const q = {
      id: uid('q'), no: await nextQuoteNo(), ts: Date.now(), validUntil: until,
      customerId: custId && customerById(custId) && customerById(custId).name === name ? custId : null,
      customer: { name, contact: f.contact.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), address: f.address.value.trim() },
      lines: S.cart.lines.map(({ key, ...l }) => ({ ...l, code: (productById(l.pid) || {}).code || '' })),
      subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total,
      taxRate: Number(S.settings.taxRate) || 0, taxInclusive: !!S.settings.taxInclusive,
      notes: f.notes.value.trim(), userId: S.user.id, userName: S.user.name, status: 'open',
    };
    await db.put('quotes', q);
    m.close();
    if (await confirmBox(`Quotation ${q.no} is saved.\n\nClear the till for the next customer?`, { ok: 'Clear the till' })) { S.cart = newCart(); }
    onSaved && onSaved();
    showQuote(q);
  };
  f.onsubmit = save;
  $('[data-ok]', m.el).onclick = save;
}

// ---------- the printed document (A4) ----------
export function quoteHTML(q) {
  const st = S.settings;
  const c = q.customer || {};
  const showCodes = q.lines.some((l) => l.code);
  const anyDisc = q.lines.some((l) => l.disc);
  const terms = String(st.quoteTerms ?? DEFAULT_QUOTE_TERMS).split('\n').map((x) => x.trim()).filter(Boolean);
  const bank = String(st.quoteBank || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const initials = (st.bizName || 'S').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const vatLabel = q.taxRate ? `VAT ${q.taxRate}%${q.taxInclusive ? ' (included)' : ''}` : '';
  const alt = curs().slice(1).map((x) => money(q.total, x.code));
  const status = quoteStatus(q);
  return `<div class="qdoc">
    <header class="qd-head">
      <div class="qd-biz">
        <div class="qd-logo">${esc(initials)}</div>
        <div>
          <div class="qd-bizname">${esc(st.bizName)}</div>
          ${st.receiptHeader ? `<div class="qd-tag">${esc(st.receiptHeader)}</div>` : ''}
          <div class="qd-small">
            ${[st.address, st.city].filter(Boolean).length ? `<div>${esc([st.address, st.city].filter(Boolean).join(', '))}</div>` : ''}
            ${st.phone ? `<div>Tel: ${esc(st.phone)}</div>` : ''}
            ${st.email ? `<div>${esc(st.email)}</div>` : ''}
            ${st.taxId ? `<div>BP / TIN: ${esc(st.taxId)}</div>` : ''}
            ${st.vatNo ? `<div>VAT No: ${esc(st.vatNo)}</div>` : ''}
          </div>
        </div>
      </div>
      <div class="qd-title">
        <h1>QUOTATION</h1>
        ${status !== 'open' ? `<div class="qd-stamp ${status}">${STATUS[status][0]}</div>` : ''}
        <table class="qd-meta">
          <tr><th>Quote no.</th><td><b>${esc(q.no)}</b></td></tr>
          <tr><th>Date</th><td>${fmtDate(q.ts)}</td></tr>
          <tr><th>Valid until</th><td><b>${fmtDate(q.validUntil)}</b></td></tr>
          <tr><th>Prepared by</th><td>${esc(q.userName)}</td></tr>
        </table>
      </div>
    </header>

    <section class="qd-to">
      <div class="qd-label">Quotation for</div>
      <div class="qd-cust">${esc(c.name)}</div>
      <div class="qd-small">
        ${c.contact ? `<div>Attn: ${esc(c.contact)}</div>` : ''}
        ${c.address ? `<div>${esc(c.address)}</div>` : ''}
        ${[c.phone && 'Tel: ' + c.phone, c.email].filter(Boolean).length ? `<div>${esc([c.phone && 'Tel: ' + c.phone, c.email].filter(Boolean).join(' · '))}</div>` : ''}
      </div>
    </section>

    <div class="qd-itemswrap"><table class="qd-items">
      <thead><tr><th class="n">#</th>${showCodes ? '<th>Code</th>' : ''}<th>Description</th><th>Unit</th><th class="r">Qty</th><th class="r">Unit price</th>${anyDisc ? '<th class="r">Discount</th>' : ''}<th class="r">Amount</th></tr></thead>
      <tbody>${q.lines.map((l, i) => `<tr>
        <td class="n">${i + 1}</td>${showCodes ? `<td class="mono">${esc(l.code || '')}</td>` : ''}
        <td>${esc(l.name)}</td><td>${esc(l.unit || 'each')}</td><td class="r">${qtyStr(l.qty)}</td>
        <td class="r">${money(l.price)}</td>${anyDisc ? `<td class="r">${l.disc ? '-' + money(l.disc) : ''}</td>` : ''}<td class="r"><b>${money(lineTotal(l))}</b></td></tr>`).join('')}</tbody>
    </table></div>

    <div class="qd-bottom">
      <div class="qd-notes">
        ${q.notes ? `<div class="qd-box"><div class="qd-label">Notes</div><div class="pre">${esc(q.notes)}</div></div>` : ''}
        ${bank.length ? `<div class="qd-box"><div class="qd-label">Banking details</div>${bank.map((b) => `<div>${esc(b)}</div>`).join('')}<div class="qd-small" style="margin-top:4px">Please use <b>${esc(q.no)}</b> as the reference when you pay.</div></div>` : ''}
      </div>
      <div class="qd-totals">
        <div><span>Subtotal</span><span>${money(q.subtotal)}</span></div>
        ${q.discount ? `<div><span>Discount</span><span>-${money(q.discount)}</span></div>` : ''}
        ${vatLabel ? `<div><span>${vatLabel}</span><span>${money(q.tax)}</span></div>` : ''}
        <div class="grand"><span>TOTAL ${esc(S.settings.currencies[0].code)}</span><span>${money(q.total)}</span></div>
        ${alt.length ? `<div class="alt"><span>Also</span><span>${alt.map(esc).join('<br>')}</span></div>` : ''}
      </div>
    </div>

    ${terms.length ? `<section class="qd-terms"><div class="qd-label">Terms and conditions</div><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></section>` : ''}

    <section class="qd-sign">
      <div><div class="qd-line"></div>Prepared by: ${esc(q.userName)}</div>
      <div><div class="qd-line"></div>Accepted by (name, signature and date)</div>
    </section>
    <footer class="qd-foot">Thank you for the opportunity to quote. · ${esc(st.bizName)}${st.phone ? ' · ' + esc(st.phone) : ''}<span>Made with Tengesa POS</span></footer>
  </div>`;
}

export function quoteText(q) {
  const st = S.settings;
  const L = [`*QUOTATION ${q.no}*`, `${st.bizName}${st.phone ? ' · ' + st.phone : ''}`, '', `For: ${q.customer.name}`, `Date: ${fmtDate(q.ts)}`, `Valid until: *${fmtDate(q.validUntil)}*`, ''];
  q.lines.forEach((l, i) => L.push(`${i + 1}. ${l.name}: ${qtyStr(l.qty)} x ${money(l.price)} = ${money(lineTotal(l))}`));
  L.push('');
  if (q.discount) L.push(`Discount: -${money(q.discount)}`);
  if (q.taxRate) L.push(`VAT ${q.taxRate}%${q.taxInclusive ? ' (incl.)' : ''}: ${money(q.tax)}`);
  L.push(`*TOTAL: ${money(q.total)}*`);
  if (q.notes) L.push('', q.notes);
  const bank = String(st.quoteBank || '').trim();
  if (bank) L.push('', '*Banking details*', bank, `Reference: ${q.no}`);
  return L.join('\n');
}

export function printQuote(q) { printHTML(quoteHTML(q), { a4: true }); }

// ---------- view one quote ----------
export function showQuote(q, refresh) {
  let fit = () => {};
  const status = quoteStatus(q);
  const example = q.id === 'example';
  const m = modal(`<div class="modal-head"><h3>Quotation ${esc(q.no)} ${statusTag(q)}</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body">
      <div class="qdoc-preview"><div class="qdoc-scale">${quoteHTML(q)}</div></div>
      ${q.status === 'sold' ? `<p class="muted small">Sold on receipt <b>${esc(q.saleNo || '')}</b>.</p>` : ''}
    </div>
    <div class="modal-foot wrap">${example ? '<span class="spacer"></span><button class="btn" data-close>Close</button><button class="btn primary" data-print><i data-i="printer"></i>Print / PDF</button></div>' : `
      ${q.status === 'open' ? '<button class="btn danger-ghost" data-cancel>Cancel quote</button>' : '<button class="btn danger-ghost" data-del><i data-i="trash-2"></i>Delete</button>'}
      <span class="spacer"></span>
      <button class="btn" data-wa><i data-i="message-circle"></i>WhatsApp</button>
      <button class="btn" data-print><i data-i="printer"></i>Print / PDF</button>
      ${status === 'open' || status === 'expired' ? '<button class="btn go" data-sell><i data-i="shopping-cart"></i>Turn into sale</button>' : '<button class="btn" data-copy><i data-i="copy"></i>Copy to till</button>'}
    </div>`}`, { wide: true, onClose: () => window.removeEventListener('resize', fit) });
  m.el.classList.add('quote-modal');
  // shrink the A4 page to fit the window
  fit = () => { const pv = $('.qdoc-preview', m.el); const sc = $('.qdoc-scale', m.el); if (pv && sc) sc.style.zoom = Math.min(1, (pv.clientWidth - 24) / 794); };
  requestAnimationFrame(fit); window.addEventListener('resize', fit);
  const done = () => { m.close(); refresh && refresh(); };
  $('[data-print]', m.el).onclick = () => printQuote(q);
  if (example) return;
  $('[data-wa]', m.el).onclick = () => window.open(whatsappLink(q.customer.phone || '', quoteText(q)), '_blank');
  const sellBtn = $('[data-sell]', m.el);
  if (sellBtn) sellBtn.onclick = async () => { if (await toCart(q, true)) m.close(); };
  const copyBtn = $('[data-copy]', m.el);
  if (copyBtn) copyBtn.onclick = async () => { if (await toCart(q, false)) m.close(); };
  const cancel = $('[data-cancel]', m.el);
  if (cancel) cancel.onclick = async () => {
    if (!(await confirmBox(`Cancel quotation ${q.no}? It stays in the list as cancelled.`, { ok: 'Cancel quote', danger: true }))) return;
    q.status = 'cancelled'; await db.put('quotes', q); toast('Quotation cancelled'); done();
  };
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => {
    if (!(await confirmBox(`Delete quotation ${q.no} for good?`, { ok: 'Delete', danger: true }))) return;
    await db.del('quotes', q.id); toast('Deleted'); done();
  };
}

// Load a quote into the till. asSale: the quote is being accepted (it gets marked when the sale completes).
async function toCart(q, asSale) {
  if (S.cart.lines.length && !(await confirmBox('The till already has items. Replace them with this quotation? (Tap Hold on the till first if you need them.)', { ok: 'Replace' }))) return false;
  let usePrices = true;
  const status = quoteStatus(q);
  const changed = q.lines.filter((l) => { const p = productById(l.pid); return p && p.price !== l.price; });
  if (changed.length) {
    usePrices = await confirmBox(`${changed.length} price(s) changed since this quote${status === 'expired' ? ' and it has expired' : ''}.\n\nUse the prices on the quotation? (No = use today's prices.)`, { ok: 'Use quoted prices' });
  }
  const cart = newCart();
  cart.lines = q.lines.map(({ code, ...l }) => {
    const p = productById(l.pid);
    return { ...l, key: uid(), price: usePrices || !p ? l.price : p.price, cost: p ? p.cost || 0 : l.cost || 0 };
  });
  cart.discount = q.discount || 0;
  cart.customerId = q.customerId && customerById(q.customerId) ? q.customerId : null;
  cart.note = asSale ? `Quotation ${q.no}${q.notes ? ' · ' + q.notes : ''}` : '';
  if (asSale) cart.quoteId = q.id;
  S.cart = cart;
  S.sell.showCart = true;
  location.hash = '#sell';
  toast(asSale ? `Quotation ${q.no} is on the till. Tap Charge when the customer pays.` : 'Items copied to the till');
  return true;
}

// Called by the till when a sale made from a quote is completed.
export async function markQuoteSold(quoteId, sale) {
  const q = quoteId && (await db.get('quotes', quoteId));
  if (!q) return;
  q.status = 'sold'; q.saleNo = sale.no; q.saleId = sale.id; q.soldAt = sale.ts;
  await db.put('quotes', q);
}

// ---------- the Quotes page ----------
export async function renderQuotes(el) {
  const all = (await db.all('quotes')).sort((a, b) => b.ts - a.ts);
  if (!el.isConnected || !location.hash.startsWith('#quotes')) return; // the user already moved to another page
  const t = Date.now();
  const by = (s) => all.filter((q) => quoteStatus(q, t) === s);
  const open = by('open');
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const wonMonth = all.filter((q) => q.status === 'sold' && (q.soldAt || q.ts) >= monthStart);
  const decided = all.filter((q) => ['sold', 'expired', 'cancelled'].includes(quoteStatus(q, t)));
  const rate = decided.length ? Math.round((by('sold').length / decided.length) * 100) : null;
  const soon = open.filter((q) => q.validUntil - t < 2 * DAY);
  el.innerHTML = `
    <div class="page-head"><p class="page-hint">Price offers for customers. They don't take stock or money until you turn them into a sale.</p>
      <div class="actions"><button class="btn primary" id="q-new"><i data-i="file-plus"></i>New quotation</button></div></div>
    <div class="cards">
      <div class="card stat"><div class="muted">Open quotes</div><div class="stat-v">${open.length}</div><div class="muted small">worth ${money(open.reduce((a, q) => a + q.total, 0))}</div></div>
      <div class="card stat"><div class="muted">Won this month</div><div class="stat-v">${money(wonMonth.reduce((a, q) => a + q.total, 0))}</div><div class="muted small">${wonMonth.length} quote(s) turned into sales</div></div>
      <div class="card stat"><div class="muted">Win rate</div><div class="stat-v">${rate === null ? '—' : rate + '%'}</div><div class="muted small">of quotes that ended</div></div>
      <div class="card stat"><div class="muted">Expiring soon</div><div class="stat-v ${soon.length ? 'amber' : ''}">${soon.length}</div><div class="muted small">in the next 2 days: follow up</div></div>
    </div>
    <div class="toolbar">
      <div class="seg wrap" id="q-f">${[['open', 'Open'], ['expired', 'Expired'], ['sold', 'Sold'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([k, v]) => `<button class="${k === qFilter ? 'on' : ''}" data-f="${k}">${v} <small>${k === 'all' ? all.length : by(k).length}</small></button>`).join('')}</div>
      <input class="input search" id="q-q" placeholder="Quote no., customer, item" value="${esc(qSearch)}">
    </div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Quote</th><th>Customer</th><th class="hide-sm">Date</th><th class="hide-sm">Valid until</th><th>Status</th><th class="r">Total</th></tr></thead><tbody id="q-rows"></tbody></table></div>`;
  const draw = () => {
    const s = qSearch.toLowerCase();
    const list = all.filter((q) => (qFilter === 'all' || quoteStatus(q, t) === qFilter)
      && (!s || q.no.toLowerCase().includes(s) || (q.customer.name || '').toLowerCase().includes(s) || q.lines.some((l) => l.name.toLowerCase().includes(s))));
    $('#q-rows', el).innerHTML = list.length ? list.map((q) => {
      const left = Math.ceil((q.validUntil - t) / DAY);
      return `<tr class="click" data-id="${q.id}">
        <td><b>${esc(q.no)}</b><div class="muted small">${q.lines.length} item(s) · ${esc(q.userName)}</div></td>
        <td><b>${esc(q.customer.name)}</b>${q.customer.phone ? `<div class="muted small">${esc(q.customer.phone)}</div>` : ''}</td>
        <td class="hide-sm">${fmtDate(q.ts)}</td>
        <td class="hide-sm">${fmtDate(q.validUntil)}${quoteStatus(q, t) === 'open' ? `<div class="muted small ${left <= 2 ? 'amber' : ''}">${left <= 1 ? 'last day' : left + ' days left'}</div>` : ''}</td>
        <td>${statusTag(q)}</td>
        <td class="r"><b>${money(q.total)}</b></td></tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">${all.length ? 'No quotations here.' : 'No quotations yet. Tap <b>New quotation</b>, add the items on the till, then tap <b>Quote</b>.'}</td></tr>`;
    $$('#q-rows tr[data-id]', el).forEach((r) => r.onclick = () => showQuote(all.find((q) => q.id === r.dataset.id), () => renderQuotes(el)));
  };
  $$('#q-f [data-f]', el).forEach((b) => b.onclick = () => { qFilter = b.dataset.f; renderQuotes(el); });
  $('#q-q', el).oninput = (e) => { qSearch = e.target.value; draw(); };
  $('#q-new', el).onclick = () => {
    location.hash = '#sell';
    toast('Add the items to the till, then tap “Quote”.');
  };
  draw();
}
