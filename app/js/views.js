import { approve } from './approve.js';
import * as db from './db.js';
import { S, money, moneyIn, curs, cur, baseCur, toBase, productById, customerById, can } from './state.js';
import { fiscalise } from './fiscal.js';
import { $, $$, esc, uid, toast, modal, confirmBox, toCents, fmtDate, fmtTime, fmtDateTime, startOfDay, isoDay, DAY } from './util.js';
import { PAYMENT_METHODS, EXPENSE_CATEGORIES } from './templates.js';
import { receiptHTML, printReceipt, printHTML, whatsappReceipt, methodLabel } from './receipt.js';

// ------------------------------------------------------------------ SALES HISTORY
let salesDay = isoDay(Date.now());
let salesQ = '';
export async function renderSales(el) {
  const from = new Date(salesDay + 'T00:00:00').getTime();
  let sales = (await db.range('sales', 'ts', from, from + DAY - 1)).sort((a, b) => b.ts - a.ts);
  if (!can('salesAll')) sales = sales.filter((s) => s.userId === S.user.id);
  const done = sales.filter((s) => s.status === 'done');
  const total = done.reduce((a, s) => a + s.total, 0);
  el.innerHTML = `
    <div class="page-head">
      <div class="actions"><input type="date" class="input" id="sd" value="${salesDay}" max="${isoDay(Date.now())}"></div></div>
    <div class="cards">
      <div class="card stat"><div class="muted">${salesDay === isoDay(Date.now()) ? 'Today' : fmtDate(from)}${can('salesAll') ? '' : ' (your sales)'}</div><div class="stat-v">${money(total)}</div><div class="muted small">${done.length} sale(s)</div></div>
      <div class="card stat"><div class="muted">Refunded</div><div class="stat-v">${sales.length - done.length}</div></div>
    </div>
    <div class="toolbar"><input class="input search" id="sq" placeholder="Receipt no., customer, item" value="${esc(salesQ)}"></div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Receipt</th><th>Time</th><th class="hide-sm">Items</th><th class="hide-sm">Paid by</th><th class="hide-sm">Cashier</th><th class="r">Total</th></tr></thead>
    <tbody id="s-rows"></tbody></table></div>`;
  const draw = () => {
    const q = salesQ.toLowerCase();
    const list = sales.filter((s) => !q || s.no.toLowerCase().includes(q) || (s.customerName || '').toLowerCase().includes(q) || s.lines.some((l) => l.name.toLowerCase().includes(q)));
    $('#s-rows', el).innerHTML = list.length ? list.map((s) => `
      <tr class="click ${s.status === 'refunded' ? 'inactive' : ''}" data-id="${s.id}">
        <td><b>${esc(s.no)}</b>${s.customerName ? `<div class="muted small">${esc(s.customerName)}</div>` : ''}${s.status === 'refunded' ? ' <span class="tag bad">refunded</span>' : ''}</td>
        <td>${fmtTime(s.ts)}</td>
        <td class="hide-sm">${s.lines.length === 1 ? esc(s.lines[0].name) : `${s.lines.length} items`}</td>
        <td class="hide-sm">${[...new Set(s.payments.map((p) => methodLabel(p.method)))].join(', ')}</td>
        <td class="hide-sm">${esc(s.userName)}</td>
        <td class="r"><b>${money(s.total)}</b></td>
      </tr>`).join('') : '<tr><td colspan="6" class="empty">No sales for this day.</td></tr>';
    $$('#s-rows tr[data-id]', el).forEach((r) => r.onclick = () => saleDetail(sales.find((s) => s.id === r.dataset.id), () => renderSales(el)));
  };
  $('#sd', el).onchange = (e) => { salesDay = e.target.value || isoDay(Date.now()); renderSales(el); };
  $('#sq', el).oninput = (e) => { salesQ = e.target.value; draw(); };
  draw();
}

export function saleDetail(sale, refresh) {
  const cust = customerById(sale.customerId);
  const m = modal(`<div class="modal-head"><h3>Receipt ${esc(sale.no)}</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body">
      ${sale.status === 'refunded' ? `<div class="warn-box">Refunded ${fmtDateTime(sale.refundedAt)} by ${esc(sale.refundBy)}${sale.refundApprovedBy ? ` (approved by ${esc(sale.refundApprovedBy)})` : ''}${sale.refundReason ? ' — ' + esc(sale.refundReason) : ''}</div>` : ''}
      ${sale.approvals && sale.approvals.length ? `<div class="approvals"><b>Manager approvals</b>${sale.approvals.map((a) => `<div><i data-i="lock-keyhole"></i>${esc(a.action)} <span class="muted">· ${esc(a.by)}</span></div>`).join('')}</div>` : ''}
      <div class="receipt-preview">${receiptHTML(sale)}</div>
    </div>
    <div class="modal-foot wrap">
      <button class="btn" data-print><i data-i="printer"></i>Print</button><button class="btn wa" data-wa>WhatsApp</button>
      ${sale.creditNote ? '<button class="btn" data-cn><i data-i="file-text"></i>Credit note</button>' : ''}
      <span class="spacer"></span>
      ${sale.status === 'done' ? `<button class="btn danger" data-refund>${can('refund') ? '' : '<i data-i="lock-keyhole"></i>'}<i data-i="undo-2"></i>Refund</button>` : ''}
    </div>`);
  $('[data-print]', m.el).onclick = () => printReceipt(sale);
  $('[data-wa]', m.el).onclick = () => whatsappReceipt(sale, cust && cust.phone);
  const cnb = $('[data-cn]', m.el);
  if (cnb) cnb.onclick = () => printHTML(receiptHTML(sale, { credit: true }));
  const r = $('[data-refund]', m.el);
  if (r) r.onclick = async () => {
    const reason = prompt('Reason for refund (e.g. faulty item, wrong item):');
    if (reason === null) return;
    if (!(await confirmBox(`Refund ${money(sale.total)}? Stock will be returned and the sale cancelled.`, { danger: true, ok: 'Refund' }))) return;
    const by = await approve('refund', `Refund ${money(sale.total)}`);
    if (!by) return;
    if (by.id !== S.user.id) sale.refundApprovedBy = by.name;
    await refundSale(sale, reason);
    m.close();
    toast('Sale refunded');
    refresh();
  };
}

async function refundSale(sale, reason) {
  const ts = Date.now();
  const touched = [], moves = [];
  for (const l of sale.lines) {
    const p = l.pid && productById(l.pid);
    if (p && p.trackStock) {
      p.stock = Math.round((p.stock + l.qty) * 1000) / 1000;
      touched.push(p);
      moves.push({ id: uid('m'), ts, productId: p.id, name: p.name, qty: l.qty, type: 'refund', ref: sale.no, userName: S.user.name, after: p.stock });
    }
  }
  const cash = {};
  for (const p of sale.payments) if (p.method === 'cash') cash[p.currency] = (cash[p.currency] || 0) + p.amount;
  if (sale.change) cash[sale.change.currency] = (cash[sale.change.currency] || 0) - sale.change.amount;
  Object.assign(sale, { status: 'refunded', refundedAt: ts, refundBy: S.user.name, refundReason: reason || '', refundCash: cash });
  // A refund is a credit note against the original receipt (it reverses the VAT in the month of the refund).
  sale.creditNote = { no: 'CN-' + sale.no, ts, total: sale.total, tax: sale.tax || 0, vat: sale.vat, vatRate: sale.vatRate, reason: reason || '' };
  const fr = await fiscalise(sale.creditNote, 'credit');
  if (fr) sale.creditNote.fiscal = fr;
  const cust = customerById(sale.customerId);
  const ctx = [];
  if (cust) {
    const onAcc = sale.payments.filter((p) => p.method === 'account').reduce((a, p) => a + p.base, 0);
    const credit = sale.payments.filter((p) => p.method === 'storecredit').reduce((a, p) => a + p.base, 0);
    if (onAcc) ctx.push({ amount: -onAcc, note: `Refund of credit sale ${sale.no}` });
    if (credit) ctx.push({ amount: -credit, note: `Store credit returned (${sale.no})` });
    if (sale.changeToCredit) ctx.push({ amount: sale.changeToCredit, note: `Change credit reversed (${sale.no})` });
    for (const x of ctx) cust.balance += x.amount;
  }
  await db.tx(['sales', 'products', 'stockMoves', 'customers', 'custTx'], (w) => {
    w.put('sales', sale);
    touched.forEach((p) => w.put('products', p, { local: true }));
    moves.forEach((mv) => w.put('stockMoves', mv));
    if (cust && ctx.length) {
      w.put('customers', cust, { local: true });
      ctx.forEach((x) => w.put('custTx', { id: uid('c'), customerId: cust.id, ts, type: 'refund', ref: sale.no, userName: S.user.name, ...x }));
    }
  });
}

// ------------------------------------------------------------------ EXPENSES
let expMonth = isoDay(Date.now()).slice(0, 7);
export async function renderExpenses(el) {
  const [y, mo] = expMonth.split('-').map(Number);
  const from = new Date(y, mo - 1, 1).getTime();
  const to = new Date(y, mo, 1).getTime() - 1;
  const list = (await db.range('expenses', 'ts', from, to)).sort((a, b) => b.ts - a.ts);
  const total = list.reduce((a, e) => a + e.amount, 0);
  const byCat = {};
  for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
  el.innerHTML = `
    <div class="page-head">
      <div class="actions"><input type="month" class="input" id="em" value="${expMonth}"><button class="btn primary" id="e-add">+ Add expense</button></div></div>
    <div class="cards">
      <div class="card stat warn"><div class="muted">Total this month</div><div class="stat-v">${money(total)}</div><div class="muted small">${list.length} expense(s)</div></div>
      ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => `<div class="card stat"><div class="muted">${esc(c)}</div><div class="stat-v">${money(v)}</div></div>`).join('')}
    </div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Category</th><th class="hide-sm">Note</th><th class="hide-sm">Paid</th><th class="r">Amount</th><th></th></tr></thead>
    <tbody>${list.length ? list.map((e) => `<tr>
      <td>${fmtDate(e.ts)}</td><td>${esc(e.category)}</td><td class="hide-sm">${esc(e.note || '')}</td>
      <td class="hide-sm">${esc(methodLabel(e.method))}${e.fromTill ? ' <span class="tag">from till</span>' : ''}</td>
      <td class="r"><b>${moneyIn(e.curAmount, e.currency)}</b>${e.currency !== baseCur().code ? `<div class="muted small">${money(e.amount)}</div>` : ''}</td>
      <td class="r">${S.user.role === 'owner' ? `<button class="btn ghost small" data-del="${e.id}"><i data-i="x"></i></button>` : ''}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">No expenses this month.</td></tr>'}</tbody></table></div>`;
  $('#em', el).onchange = (e) => { expMonth = e.target.value || expMonth; renderExpenses(el); };
  $('#e-add', el).onclick = () => addExpense(() => renderExpenses(el));
  $$('[data-del]', el).forEach((b) => b.onclick = async () => {
    if (!(await confirmBox('Delete this expense?', { danger: true, ok: 'Delete' }))) return;
    await db.del('expenses', b.dataset.del);
    renderExpenses(el);
  });
}

export function addExpense(done) {
  const m = modal(`<div class="modal-head"><h3>Add expense</h3></div>
    <form class="modal-body form">
      <label>Category<select class="input" name="cat">${EXPENSE_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <div class="row">
        <label class="grow">Amount<input class="input big" name="amt" type="number" step="0.01" min="0" required autofocus inputmode="decimal"></label>
        <label>Currency<select class="input big" name="cur">${curs().map((c) => `<option>${esc(c.code)}</option>`).join('')}</select></label>
      </div>
      <label>Paid with<select class="input" name="method">${PAYMENT_METHODS.filter((p) => !['account', 'storecredit'].includes(p.id)).map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" name="till" checked> Cash taken from the till (affects cash-up)</label>
      <label>Note<input class="input" name="note" placeholder="e.g. transport to Mbare"></label>
      ${Number(S.settings.taxRate) > 0 ? `<label class="check"><input type="checkbox" name="hasVat"> VAT invoice from supplier</label>
      <div class="vat-fields" hidden>
        <div class="row"><label class="grow">VAT on the invoice<input class="input" name="vat" type="number" step="0.01" min="0" inputmode="decimal"></label>
        <label class="grow">Supplier VAT no.<input class="input" name="supVat"></label></div>
        <label>Supplier<input class="input" name="supplier"></label>
      </div>` : ''}
      <label>Date<input class="input" name="date" type="date" value="${isoDay(Date.now())}" max="${isoDay(Date.now())}"></label>
    </form>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`);
  const f = $('form', m.el);
  const r = (Number(S.settings.taxRate) || 0) / 100;
  if (f.hasVat) {
    const vf = $('.vat-fields', m.el);
    const guess = () => { const a = toCents(f.amt.value); if (a > 0) f.vat.value = ((a - Math.round(a / (1 + r))) / 100).toFixed(2); };
    f.hasVat.onchange = () => { vf.hidden = !f.hasVat.checked; if (f.hasVat.checked && !f.vat.value) guess(); };
    f.amt.addEventListener('input', () => { if (f.hasVat.checked && !f.vat.dataset.touched) guess(); });
    f.vat.addEventListener('input', () => { f.vat.dataset.touched = '1'; });
  }
  const go = async (e) => {
    e && e.preventDefault();
    const curAmount = toCents(f.amt.value);
    if (curAmount <= 0) return toast('Enter the amount', 'err');
    const vatCur = f.hasVat && f.hasVat.checked ? toCents(f.vat.value) : 0;
    if (vatCur > curAmount) return toast('VAT cannot be more than the amount', 'err');
    const isToday = f.date.value === isoDay(Date.now());
    const ts = isToday ? Date.now() : new Date(f.date.value + 'T12:00:00').getTime();
    await db.put('expenses', {
      id: uid('e'), ts, category: f.cat.value, currency: f.cur.value, curAmount, amount: toBase(curAmount, f.cur.value),
      method: f.method.value, fromTill: f.till.checked && f.method.value === 'cash', note: f.note.value.trim(), userName: S.user.name,
      ...(vatCur ? { vat: toBase(vatCur, f.cur.value), curVat: vatCur, supplier: f.supplier.value.trim(), supplierVat: f.supVat.value.trim() } : {}),
    });
    m.close();
    toast('Expense saved');
    done && done();
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
}

// ------------------------------------------------------------------ CASH-UP (end of day / shift)
export async function cashPosition(from, to, dev) {
  const mine = (x) => !dev || !x.dev || x.dev === dev; // each till has its own cash drawer
  const [sales, txs, exps] = await Promise.all([db.all('sales'), db.range('custTx', 'ts', from, to), db.range('expenses', 'ts', from, to)]);
  const codes = curs().map((c) => c.code);
  const z = () => Object.fromEntries(codes.map((c) => [c, 0]));
  const r = { cashSales: z(), change: z(), debtPaid: z(), expenses: z(), refunds: z(), other: {}, salesTotal: 0, salesCount: 0, refundsTotal: 0 };
  for (const s of sales) {
    if (!mine(s)) continue;
    if (s.ts >= from && s.ts <= to) {
      r.salesTotal += s.total; r.salesCount++;
      for (const p of s.payments) {
        if (p.method === 'cash') r.cashSales[p.currency] = (r.cashSales[p.currency] || 0) + p.amount;
        else r.other[p.method] = (r.other[p.method] || 0) + p.base;
      }
      if (s.change) r.change[s.change.currency] = (r.change[s.change.currency] || 0) + s.change.amount;
    }
    if (s.status === 'refunded' && s.refundedAt >= from && s.refundedAt <= to) {
      r.refundsTotal += s.total;
      for (const [c, v] of Object.entries(s.refundCash || {})) r.refunds[c] = (r.refunds[c] || 0) + v;
    }
  }
  for (const t of txs) if (mine(t) && t.type === 'payment' && t.method === 'cash') r.debtPaid[t.currency] = (r.debtPaid[t.currency] || 0) + t.curAmount;
  for (const e of exps) if (mine(e) && e.fromTill) r.expenses[e.currency] = (r.expenses[e.currency] || 0) + e.curAmount;
  return r;
}

export async function renderCashup(el) {
  const dev = await db.kvGet('device');
  const last = (await db.all('cashups')).filter((c) => !c.dev || c.dev === dev).sort((a, b) => b.ts - a.ts);
  const prev = last[0];
  const from = prev ? prev.ts + 1 : startOfDay();
  const to = Date.now();
  const pos = await cashPosition(from, to, dev);
  const codes = curs().map((c) => c.code);
  const float = (c) => (prev && prev.leaveFloat ? prev.leaveFloat[c] || 0 : 0);
  const expected = Object.fromEntries(codes.map((c) => [c, float(c) + pos.cashSales[c] - pos.change[c] + pos.debtPaid[c] - pos.expenses[c] - pos.refunds[c]]));
  el.innerHTML = `
    <div class="page-head"><span class="tag">This till only</span></div>
    <p class="muted">Since ${prev ? `last cash-up ${fmtDateTime(prev.ts)} by ${esc(prev.userName)}` : `start of today ${fmtDate(from)}`}. Sales: <b>${money(pos.salesTotal)}</b> (${pos.salesCount})</p>
    <div class="card">
      <div class="table-wrap"><table class="table cashup">
        <thead><tr><th></th>${codes.map((c) => `<th class="r">${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>
          <tr><td>Opening float</td>${codes.map((c) => `<td class="r">${moneyIn(float(c), c)}</td>`).join('')}</tr>
          <tr><td>+ Cash sales</td>${codes.map((c) => `<td class="r">${moneyIn(pos.cashSales[c], c)}</td>`).join('')}</tr>
          <tr><td>− Change given</td>${codes.map((c) => `<td class="r">${moneyIn(pos.change[c], c)}</td>`).join('')}</tr>
          <tr><td>+ Debts paid in cash</td>${codes.map((c) => `<td class="r">${moneyIn(pos.debtPaid[c], c)}</td>`).join('')}</tr>
          <tr><td>− Expenses from till</td>${codes.map((c) => `<td class="r">${moneyIn(pos.expenses[c], c)}</td>`).join('')}</tr>
          <tr><td>− Cash refunds</td>${codes.map((c) => `<td class="r">${moneyIn(pos.refunds[c], c)}</td>`).join('')}</tr>
          <tr class="b"><td>Expected in drawer</td>${codes.map((c) => `<td class="r">${moneyIn(expected[c], c)}</td>`).join('')}</tr>
          <tr><td><b>Counted</b></td>${codes.map((c) => `<td class="r"><input class="input count" data-c="${c}" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></td>`).join('')}</tr>
          <tr class="b"><td>Over / short</td>${codes.map((c) => `<td class="r" data-var="${c}">—</td>`).join('')}</tr>
          <tr><td>Leave as float for tomorrow</td>${codes.map((c) => `<td class="r"><input class="input count" data-f="${c}" type="number" step="0.01" min="0" placeholder="0.00"></td>`).join('')}</tr>
        </tbody></table></div>
    </div>
    <div class="card">
      <h3>Other payments (check against EcoCash / bank statements)</h3>
      <div class="list">${Object.keys(pos.other).length ? Object.entries(pos.other).map(([k, v]) => `<div class="list-row"><span class="grow">${esc(methodLabel(k))}</span><b>${money(v)}</b></div>`).join('') : '<div class="muted">None</div>'}</div>
    </div>
    <label>Notes<input class="input" id="cu-notes" placeholder="e.g. $2 short, gave change in sweets"></label>
    <div class="btn-row"><button class="btn primary big" id="cu-save"><i data-i="check"></i>Close day & print report</button></div>
    ${last.length ? `<h3>Previous cash-ups</h3><div class="list">${last.slice(0, 20).map((c) => `<div class="list-row"><span class="grow">${fmtDateTime(c.ts)} · ${esc(c.userName)}</span><span>${money(c.salesTotal)}</span>${Object.entries(c.variance || {}).filter(([, v]) => v).map(([k, v]) => `<span class="tag ${v < 0 ? 'bad' : 'good'}">${k} ${v < 0 ? '' : '+'}${(v / 100).toFixed(2)}</span>`).join('')}</div>`).join('')}</div>` : ''}`;
  const variance = {};
  $$('[data-c]', el).forEach((i) => i.oninput = () => {
    const c = i.dataset.c;
    if (i.value === '') { $(`[data-var="${c}"]`, el).textContent = '—'; delete variance[c]; return; }
    const v = toCents(i.value) - expected[c];
    variance[c] = v;
    const cell = $(`[data-var="${c}"]`, el);
    cell.textContent = v === 0 ? 'Balanced ✔' : `${v > 0 ? '+' : ''}${moneyIn(v, c)}`;
    cell.className = 'r ' + (v < 0 ? 'red' : 'green');
  });
  $('#cu-save', el).onclick = async () => {
    const counted = Object.fromEntries($$('[data-c]', el).map((i) => [i.dataset.c, i.value === '' ? null : toCents(i.value)]));
    if (Object.values(counted).every((v) => v === null) && !(await confirmBox('You did not enter counted cash. Close the day anyway?'))) return;
    const leaveFloat = Object.fromEntries($$('[data-f]', el).map((i) => [i.dataset.f, toCents(i.value)]));
    const rec = { id: uid('z'), ts: Date.now(), from, userName: S.user.name, expected, counted, variance, leaveFloat, salesTotal: pos.salesTotal, salesCount: pos.salesCount, other: pos.other, notes: $('#cu-notes', el).value };
    await db.put('cashups', rec);
    printHTML(zReport(rec, pos));
    toast('Day closed');
    renderCashup(el);
  };
}

function zReport(rec, pos) {
  const codes = Object.keys(rec.expected);
  return `<div class="receipt w${S.settings.printerWidth}">
    <div class="c b big">${esc(S.settings.bizName)}</div><div class="c b">CASH-UP REPORT</div>
    <div>From: ${fmtDateTime(rec.from)}</div><div>To: ${fmtDateTime(rec.ts)}</div><div>By: ${esc(rec.userName)}</div>
    <div class="hr"></div>
    <table><tr><td>Sales (${rec.salesCount})</td><td class="r">${money(rec.salesTotal)}</td></tr>
    ${pos.refundsTotal ? `<tr><td>Refunds</td><td class="r">-${money(pos.refundsTotal)}</td></tr>` : ''}
    ${Object.entries(rec.other).map(([k, v]) => `<tr><td>${esc(methodLabel(k))}</td><td class="r">${money(v)}</td></tr>`).join('')}</table>
    <div class="hr"></div>
    ${codes.map((c) => `<div class="b">${esc(c)} cash</div><table>
      <tr><td>Expected</td><td class="r">${moneyIn(rec.expected[c], c)}</td></tr>
      <tr><td>Counted</td><td class="r">${rec.counted[c] == null ? '-' : moneyIn(rec.counted[c], c)}</td></tr>
      <tr><td>Over/short</td><td class="r">${rec.variance[c] == null ? '-' : moneyIn(rec.variance[c], c)}</td></tr></table>`).join('')}
    ${rec.notes ? `<div class="hr"></div><div>${esc(rec.notes)}</div>` : ''}
    <div class="hr"></div><div>Signed: ______________</div></div>`;
}

export { cur };
