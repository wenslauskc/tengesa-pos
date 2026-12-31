import { S, money, moneyIn, lineTotal, cur, shopLogo } from './state.js';
import { isVatShop, verifyCode } from './fiscal.js';
import { esc, fmtDateTime, whatsappLink, toast } from './util.js';
import { printDirect } from './printer.js';
import { PAYMENT_METHODS } from './templates.js';

const methodLabel = (id) => (PAYMENT_METHODS.find((m) => m.id === id) || { label: id }).label;
const qtyStr = (q) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, ''));

// VAT lines for a sale: "VAT 15.5% on $10.00  $1.34", "Zero-rated  $4.00", "Exempt  $2.00"
function vatRows(doc) {
  const v = doc.vat;
  if (!v) return doc.tax ? `<tr><td>VAT ${doc.vatRate ?? S.settings.taxRate}%</td><td class="r">${money(doc.tax)}</td></tr>` : '';
  const rate = doc.vatRate ?? S.settings.taxRate;
  return [
    v.std ? `<tr><td>VAT ${rate}% on ${money(v.std.net)}</td><td class="r">${money(v.std.tax)}</td></tr>` : '',
    v.zero ? `<tr><td>Zero-rated</td><td class="r">${money(v.zero.net)}</td></tr>` : '',
    v.exempt ? `<tr><td>Exempt</td><td class="r">${money(v.exempt.net)}</td></tr>` : '',
  ].join('');
}
function fiscalBlock(r) {
  if (!r) return '';
  return `<div class="hr"></div>
    <div class="c tiny">Fiscal day ${r.dayNo} · No. ${r.counter} · ${r.globalNo}</div>
    <div class="c tiny">Device ${esc(r.deviceId)}</div>
    <div class="c tiny">Verification ${verifyCode(r)}</div>`;
}

export function receiptHTML(sale, { credit = false } = {}) {
  const st = S.settings;
  const cn = credit && sale.creditNote;
  const vatShop = isVatShop();
  const title = cn ? 'CREDIT NOTE' : vatShop ? 'TAX INVOICE' : '';
  const b = sale.buyer;
  const lines = sale.lines.map((l) => `
    <tr><td colspan="2">${esc(l.name)}</td></tr>
    <tr><td>${qtyStr(l.qty)} ${l.unit && l.unit !== 'each' ? esc(l.unit) : 'x'} ${money(l.price)}${l.disc ? ` <small>(-${money(l.disc)})</small>` : ''}</td><td class="r">${money(lineTotal(l))}</td></tr>`).join('');
  const pays = sale.payments.map((p) => `<tr><td>${esc(methodLabel(p.method))} ${p.currency !== S.settings.currencies[0].code ? esc(p.currency) : ''}</td><td class="r">${moneyIn(p.amount, p.currency)}</td></tr>`).join('');
  const alt = S.settings.currencies.filter((c, i) => i > 0 && c.on)
    .map((c) => `<div class="alt">${esc(c.code)} @ ${c.rate}: ${money(sale.total, c.code)}</div>`).join('');
  return `<div class="receipt w${st.printerWidth}">
    ${st.logoOnReceipt !== false && shopLogo() ? `<div class="c"><img class="r-logo" src="${shopLogo()}" alt=""></div>` : ''}
    <div class="c b big">${esc(st.bizName)}</div>
    ${st.motto ? `<div class="c">${esc(st.motto)}</div>` : ''}
    ${st.receiptHeader ? `<div class="c">${esc(st.receiptHeader)}</div>` : ''}
    ${st.address || st.city ? `<div class="c">${esc([st.address, st.city].filter(Boolean).join(', '))}</div>` : ''}
    ${st.phone ? `<div class="c">Tel: ${esc(st.phone)}</div>` : ''}
    ${st.taxId ? `<div class="c">BP/TIN: ${esc(st.taxId)}</div>` : ''}
    ${st.vatNo ? `<div class="c">VAT No: ${esc(st.vatNo)}</div>` : ''}
    <div class="hr"></div>
    ${title ? `<div class="c b">${title}</div>` : ''}
    ${cn ? `<div>Credit note: <b>${esc(cn.no)}</b></div><div>For receipt: ${esc(sale.no)} (${fmtDateTime(sale.ts)})</div><div>${fmtDateTime(cn.ts)}</div>${cn.reason ? `<div>Reason: ${esc(cn.reason)}</div>` : ''}`
    : `<div>${vatShop ? 'Invoice' : 'Receipt'}: <b>${esc(sale.no)}</b>${sale.status === 'refunded' ? ' <b>(REFUNDED)</b>' : ''}</div><div>${fmtDateTime(sale.ts)}</div>`}
    <div>Served by: ${esc(sale.userName)}</div>
    ${b ? `<div>Buyer: ${esc(b.name)}</div>${b.address ? `<div>${esc(b.address)}</div>` : ''}${b.taxId ? `<div>Buyer TIN: ${esc(b.taxId)}</div>` : ''}${b.vatNo ? `<div>Buyer VAT: ${esc(b.vatNo)}</div>` : ''}`
    : sale.customerName ? `<div>Customer: ${esc(sale.customerName)}</div>` : ''}
    <div class="hr"></div>
    <table>${lines}</table>
    <div class="hr"></div>
    <table>
      ${sale.discount ? `<tr><td>Subtotal</td><td class="r">${money(sale.subtotal)}</td></tr><tr><td>Discount</td><td class="r">-${money(sale.discount)}</td></tr>` : ''}
      ${vatRows(sale)}
      <tr class="b big"><td>${cn ? 'CREDIT' : 'TOTAL'}</td><td class="r">${cn ? '-' : ''}${money(sale.total)}</td></tr>
    </table>
    ${cn ? '' : `${alt}
    <div class="hr"></div>
    <table>${pays}
      ${sale.change && sale.change.amount ? `<tr><td>Change</td><td class="r">${moneyIn(sale.change.amount, sale.change.currency)}</td></tr>` : ''}
      ${sale.changeToCredit ? `<tr><td>Change kept as credit</td><td class="r">${money(sale.changeToCredit)}</td></tr>` : ''}
    </table>`}
    ${fiscalBlock(cn ? cn.fiscal : sale.fiscal)}
    <div class="hr"></div>
    <div class="c">${esc(st.receiptFooter || '')}</div>
    <div class="c tiny">Powered by Tengesa POS</div>
  </div>`;
}

export function receiptText(sale) {
  const st = S.settings;
  const L = [];
  L.push(`*${st.bizName}*`);
  if (st.phone) L.push(`Tel: ${st.phone}`);
  L.push(`Receipt ${sale.no} - ${fmtDateTime(sale.ts)}`);
  L.push('');
  for (const l of sale.lines) L.push(`${qtyStr(l.qty)} x ${l.name} = ${money(lineTotal(l))}`);
  L.push('');
  if (sale.discount) L.push(`Discount: -${money(sale.discount)}`);
  L.push(`*TOTAL: ${money(sale.total)}*`);
  for (const c of S.settings.currencies.slice(1).filter((c) => c.on)) L.push(`(${money(sale.total, c.code)})`);
  for (const p of sale.payments) L.push(`Paid ${methodLabel(p.method)}: ${moneyIn(p.amount, p.currency)}`);
  if (sale.change && sale.change.amount) L.push(`Change: ${moneyIn(sale.change.amount, sale.change.currency)}`);
  if (sale.changeToCredit) L.push(`Change kept as credit: ${money(sale.changeToCredit)}`);
  L.push('');
  if (st.receiptFooter) L.push(st.receiptFooter);
  return L.join('\n');
}

export function printHTML(html, { a4 = false } = {}) {
  let area = document.getElementById('print-area');
  if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.appendChild(area); }
  area.innerHTML = html;
  document.body.classList.add('printing');
  document.body.classList.toggle('print-a4', a4);
  const done = () => { document.body.classList.remove('printing', 'print-a4'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
}
export async function printReceipt(sale, opts = {}) {
  try { if (await printDirect(sale, opts)) return; } catch (e) { toast(`Printer: ${String(e.message).replace(/\.$/, '')}. Using normal print.`, 'err'); }
  printHTML(receiptHTML(sale, opts));
}

export function whatsappReceipt(sale, phone) {
  window.open(whatsappLink(phone || '', receiptText(sale)), '_blank');
}
export { methodLabel, qtyStr, cur };
