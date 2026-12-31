// Monthly VAT report: output VAT on sales, less credit notes (refunds), less input VAT on
// supplier invoices. Figures to help fill in the VAT return; an accountant should check them.
import * as db from './db.js';
import { S, money, VAT_CLASSES } from './state.js';
import { $, esc, fmtDate, download, toCSV, DAY } from './util.js';
import { printHTML } from './receipt.js';
import { verifyCode } from './fiscal.js';

let month = new Date().toISOString().slice(0, 7);
const CLS = { ...VAT_CLASSES, none: 'No VAT charged' };

function monthRange(m) {
  const [y, mo] = m.split('-').map(Number);
  return [new Date(y, mo - 1, 1).getTime(), new Date(y, mo, 1).getTime() - 1];
}
// The VAT split of a sale. Sales made before VAT types existed only have a total tax figure.
function split(doc) {
  if (doc.vat) return doc.vat;
  return doc.tax ? { std: { net: doc.total - doc.tax, tax: doc.tax } } : { none: { net: doc.total, tax: 0 } };
}
function add(into, v, sign = 1) {
  for (const [k, x] of Object.entries(v)) {
    const t = into[k] || (into[k] = { net: 0, tax: 0 });
    t.net += sign * x.net; t.tax += sign * x.tax;
  }
}
const sumTax = (o) => Object.values(o).reduce((a, x) => a + x.tax, 0);
const sumNet = (o) => Object.values(o).reduce((a, x) => a + x.net, 0);

export async function vatFigures(m = month) {
  const [from, to] = monthRange(m);
  const [sales, exps] = await Promise.all([db.range('sales', 'ts', from - 400 * DAY, to), db.range('expenses', 'ts', from, to)]);
  const out = {}, credits = {}, docs = [];
  for (const s of sales) {
    if (s.ts >= from && s.ts <= to) { add(out, split(s)); docs.push({ type: 'Invoice', no: s.no, ts: s.ts, s, v: split(s), total: s.total, f: s.fiscal }); }
    if (s.status === 'refunded' && s.refundedAt >= from && s.refundedAt <= to) {
      add(credits, split(s));
      docs.push({ type: 'Credit note', no: s.creditNote ? s.creditNote.no : 'CN-' + s.no, ts: s.refundedAt, s, v: split(s), total: -s.total, f: s.creditNote && s.creditNote.fiscal, credit: true });
    }
  }
  const inputs = exps.filter((e) => e.vat > 0);
  const outputVat = sumTax(out) - sumTax(credits);
  const inputVat = inputs.reduce((a, e) => a + e.vat, 0);
  return { from, to, out, credits, docs: docs.sort((a, b) => a.ts - b.ts), inputs, outputVat, inputVat, net: outputVat - inputVat };
}

export async function renderVat(el) {
  const F = await vatFigures();
  const keys = [...new Set([...Object.keys(F.out), ...Object.keys(F.credits)])].sort((a, b) => Object.keys(CLS).indexOf(a) - Object.keys(CLS).indexOf(b));
  const row = (k) => {
    const o = F.out[k] || { net: 0, tax: 0 }, c = F.credits[k] || { net: 0, tax: 0 };
    return `<tr><td>${esc(CLS[k] || k)}${k === 'std' ? ` <span class="muted small">${esc(String(S.settings.taxRate))}%</span>` : ''}</td>
      <td class="r">${money(o.net)}</td><td class="r">${money(o.tax)}</td><td class="r">${c.net ? '−' + money(c.net) : '—'}</td><td class="r">${c.tax ? '−' + money(c.tax) : '—'}</td></tr>`;
  };
  const missingVatNo = F.inputs.filter((e) => !e.supplierVat).length;
  el.innerHTML = `
    <div class="page-head"><a href="#reports" class="btn ghost"><i data-i="arrow-left"></i>Reports</a>
      <div class="actions"><input type="month" class="input" id="v-m" value="${month}" max="${new Date().toISOString().slice(0, 7)}">
      <button class="btn" id="v-csv"><i data-i="file-down"></i>CSV</button><button class="btn" id="v-print"><i data-i="printer"></i>Print</button></div></div>
    ${!(S.settings.vatNo || '').trim() || !(Number(S.settings.taxRate) > 0) ? '<div class="warn-box">Add your VAT number and VAT rate in Settings to charge VAT.</div>' : ''}
    <div class="cards">
      <div class="card stat"><div class="muted">Output VAT</div><div class="stat-v">${money(F.outputVat)}</div><div class="muted small">on sales, less credit notes</div></div>
      <div class="card stat"><div class="muted">Input VAT</div><div class="stat-v">${money(F.inputVat)}</div><div class="muted small">${F.inputs.length} supplier invoice(s)</div></div>
      <div class="card stat ${F.net > 0 ? 'warn' : 'good'}"><div class="muted">${F.net >= 0 ? 'VAT to pay' : 'VAT to claim back'}</div><div class="stat-v">${money(Math.abs(F.net))}</div><div class="muted small">${fmtDate(F.from)} – ${fmtDate(F.to)}</div></div>
    </div>
    <div class="card"><h3>Sales</h3>
      <div class="table-wrap flat"><table class="table"><thead><tr><th>VAT type</th><th class="r">Sales (excl. VAT)</th><th class="r">VAT</th><th class="r">Credit notes</th><th class="r">VAT</th></tr></thead>
      <tbody>${keys.map(row).join('') || '<tr><td colspan="5" class="empty">No sales this month.</td></tr>'}</tbody>
      <tfoot><tr><td>Total</td><td class="r">${money(sumNet(F.out))}</td><td class="r">${money(sumTax(F.out))}</td><td class="r">${sumNet(F.credits) ? '−' + money(sumNet(F.credits)) : '—'}</td><td class="r">${sumTax(F.credits) ? '−' + money(sumTax(F.credits)) : '—'}</td></tr></tfoot></table></div>
    </div>
    <div class="card"><h3>Supplier invoices</h3>
      ${missingVatNo ? `<div class="warn-box">${missingVatNo} invoice(s) have no supplier VAT number.</div>` : ''}
      <div class="table-wrap flat"><table class="table"><thead><tr><th>Date</th><th>Supplier</th><th>VAT no.</th><th class="r">Amount</th><th class="r">VAT</th></tr></thead>
      <tbody>${F.inputs.map((e) => `<tr><td>${fmtDate(e.ts)}</td><td>${esc(e.supplier || e.category)}</td><td>${e.supplierVat ? esc(e.supplierVat) : '<span class="tag warn">missing</span>'}</td><td class="r">${money(e.amount)}</td><td class="r">${money(e.vat)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No VAT invoices. Tick “VAT invoice” when adding an expense.</td></tr>'}</tbody></table></div>
    </div>`;
  $('#v-m', el).onchange = (e) => { if (e.target.value) { month = e.target.value; renderVat(el); } };
  $('#v-csv', el).onclick = () => exportCSV(F);
  $('#v-print', el).onclick = () => printHTML(printable(F, keys), { a4: true });
}

function exportCSV(F) {
  const head = ['Date', 'Type', 'Number', 'Buyer', 'Buyer TIN', 'Buyer VAT', 'Standard (excl. VAT)', 'VAT', 'Zero-rated', 'Exempt', 'No VAT', 'Total', 'Fiscal day', 'Fiscal no.', 'Verification'];
  const c = (x) => (x / 100).toFixed(2);
  const rows = F.docs.map((d) => {
    const sg = d.credit ? -1 : 1, v = d.v, b = d.s.buyer || {};
    return [new Date(d.ts).toISOString().slice(0, 16).replace('T', ' '), d.type, d.no, b.name || d.s.customerName || '', b.taxId || '', b.vatNo || '',
      c(sg * (v.std?.net || 0)), c(sg * (v.std?.tax || 0)), c(sg * (v.zero?.net || 0)), c(sg * (v.exempt?.net || 0)), c(sg * (v.none?.net || 0)), c(d.total),
      d.f ? d.f.dayNo : '', d.f ? d.f.globalNo : '', verifyCode(d.f)];
  });
  const inputs = F.inputs.map((e) => [new Date(e.ts).toISOString().slice(0, 10), 'Supplier invoice', '', e.supplier || e.category, '', e.supplierVat || '', c(e.amount - e.vat), c(e.vat), '', '', '', c(e.amount), '', '', '']);
  download(`vat-${month}.csv`, toCSV([head, ...rows, [], ['Input VAT'], ...inputs, [], ['Output VAT', c(F.outputVat)], ['Input VAT', c(F.inputVat)], ['Net VAT', c(F.net)]]), 'text/csv');
}

function printable(F, keys) {
  const st = S.settings;
  return `<div class="qdoc vatdoc">
    <h2>VAT summary · ${esc(new Date(F.from).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }))}</h2>
    <p><b>${esc(st.bizName)}</b><br>TIN ${esc(st.taxId || '—')} · VAT ${esc(st.vatNo || '—')}</p>
    <table class="vt"><tr><th>VAT type</th><th>Sales excl. VAT</th><th>VAT</th><th>Credit notes</th><th>VAT</th></tr>
    ${keys.map((k) => { const o = F.out[k] || { net: 0, tax: 0 }, c = F.credits[k] || { net: 0, tax: 0 }; return `<tr><td>${esc(CLS[k] || k)}</td><td>${money(o.net)}</td><td>${money(o.tax)}</td><td>${money(-c.net)}</td><td>${money(-c.tax)}</td></tr>`; }).join('')}
    </table>
    <table class="vt sum"><tr><td>Output VAT</td><td>${money(F.outputVat)}</td></tr><tr><td>Input VAT (${F.inputs.length} invoices)</td><td>${money(F.inputVat)}</td></tr>
    <tr><td><b>${F.net >= 0 ? 'VAT to pay' : 'VAT to claim back'}</b></td><td><b>${money(Math.abs(F.net))}</b></td></tr></table>
    <p class="small">Printed ${fmtDate(Date.now())} from Tengesa POS. Please check with your accountant before filing.</p></div>`;
}
