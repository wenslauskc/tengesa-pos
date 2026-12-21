import * as db from './db.js';
import { kvGet } from './db.js';
import { S, money, productById } from './state.js';
import { $, $$, esc, fmtDate, startOfDay, isoDay, DAY, download, toCSV, fmtDateTime } from './util.js';
import { methodLabel, qtyStr } from './receipt.js';

let period = 'today';
let custom = { from: isoDay(Date.now() - 6 * DAY), to: isoDay(Date.now()) };

function rangeFor(p) {
  const today = startOfDay();
  const d = new Date();
  switch (p) {
    case 'today': return [today, Date.now()];
    case 'yesterday': return [today - DAY, today - 1];
    case 'week': { const dow = (d.getDay() + 6) % 7; return [today - dow * DAY, Date.now()]; }
    case 'month': return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), Date.now()];
    case 'lastmonth': return [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime() - 1];
    case 'year': return [new Date(d.getFullYear(), 0, 1).getTime(), Date.now()];
    default: return [new Date(custom.from + 'T00:00:00').getTime(), new Date(custom.to + 'T23:59:59').getTime()];
  }
}

export async function renderReports(el) {
  const [from, to] = rangeFor(period);
  const [allSales, exps] = await Promise.all([db.range('sales', 'ts', from, to), db.range('expenses', 'ts', from, to)]);
  const sales = allSales.filter((s) => s.status === 'done');
  const refunds = allSales.filter((s) => s.status === 'refunded');
  const revenue = sales.reduce((a, s) => a + s.total, 0);
  const tax = sales.reduce((a, s) => a + (s.tax || 0), 0);
  let cogs = 0, items = 0;
  const prod = {}, cats = {}, methods = {}, cashiers = {}, tills = {}, hours = new Array(24).fill(0);
  const tillNames = ((await kvGet('shopInfo')) || {}).tills || {};
  for (const s of sales) {
    // spread whole-sale discount across lines proportionally for product profit
    const lineSum = s.lines.reduce((a, l) => a + Math.round(l.qty * l.price) - (l.disc || 0), 0) || 1;
    const factor = (lineSum - (s.discount || 0)) / lineSum;
    for (const l of s.lines) {
      const rev = (Math.round(l.qty * l.price) - (l.disc || 0)) * factor;
      const cost = Math.round(l.qty * (l.cost || 0));
      cogs += cost; items += l.qty;
      const k = l.pid || 'q:' + l.name;
      const p = prod[k] || (prod[k] = { name: l.name, qty: 0, rev: 0, profit: 0 });
      p.qty += l.qty; p.rev += rev; p.profit += rev - cost;
      const cat = (l.pid && productById(l.pid)?.category) || 'Other';
      cats[cat] = (cats[cat] || 0) + rev;
    }
    for (const p of s.payments) methods[p.method] = (methods[p.method] || 0) + p.base;
    if (s.change) methods.cash = (methods.cash || 0) - s.change.base;
    if (s.changeToCredit) methods.cash = (methods.cash || 0) - s.changeToCredit;
    const c = cashiers[s.userName] || (cashiers[s.userName] = { n: 0, total: 0 });
    c.n++; c.total += s.total;
    const tn = tillNames[s.dev] || 'Till ' + String(s.dev || '?').slice(1, 4);
    const tl = tills[tn] || (tills[tn] = { n: 0, total: 0 });
    tl.n++; tl.total += s.total;
    hours[new Date(s.ts).getHours()] += s.total;
  }
  const expTotal = exps.reduce((a, e) => a + e.amount, 0);
  const gross = revenue - tax - cogs;
  const net = gross - expTotal;
  const days = [];
  for (let t = startOfDay(from); t <= to; t += DAY) days.push(t);
  const daily = days.map((d) => ({ d, v: sales.filter((s) => s.ts >= d && s.ts < d + DAY).reduce((a, s) => a + s.total, 0) }));
  const top = Object.values(prod).sort((a, b) => b.rev - a.rev);
  const showProfit = S.user.role === 'owner' || S.user.role === 'manager';

  el.innerHTML = `
    <div class="page-head"><p class="page-hint">See how your business is doing: sales, profit and what sells best.</p><div class="actions"><button class="btn" id="r-csv">Export sales CSV</button></div></div>
    <div class="toolbar">
      <div class="seg wrap">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['custom', 'Custom']]
    .map(([k, v]) => `<button class="${period === k ? 'on' : ''}" data-p="${k}">${v}</button>`).join('')}</div>
      ${period === 'custom' ? `<input type="date" class="input" id="r-from" value="${custom.from}"> to <input type="date" class="input" id="r-to" value="${custom.to}">` : ''}
    </div>
    <p class="muted small">${fmtDate(from)} – ${fmtDate(to)}</p>
    <div class="cards">
      <div class="card stat"><div class="muted">Sales</div><div class="stat-v">${money(revenue)}</div><div class="muted small">${sales.length} sale(s) · avg ${money(sales.length ? Math.round(revenue / sales.length) : 0)}</div></div>
      ${showProfit ? `
      <div class="card stat"><div class="muted">Gross profit</div><div class="stat-v">${money(Math.round(gross))}</div><div class="muted small">${revenue ? Math.round((gross / revenue) * 100) : 0}% margin · after cost of goods${tax ? ' & VAT' : ''}</div></div>
      <div class="card stat warn"><div class="muted">Expenses</div><div class="stat-v">${money(expTotal)}</div></div>
      <div class="card stat ${net >= 0 ? 'good' : 'bad'}"><div class="muted">Net profit</div><div class="stat-v">${money(Math.round(net))}</div><div class="muted small">${net >= 0 ? '▲ making money' : '▼ loss this period'}</div></div>` : ''}
      <div class="card stat"><div class="muted">Items sold</div><div class="stat-v">${qtyStr(Math.round(items * 100) / 100)}</div>${refunds.length ? `<div class="muted small">${refunds.length} refund(s) ${money(refunds.reduce((a, s) => a + s.total, 0))}</div>` : ''}</div>
    </div>
    ${days.length > 1 ? `<div class="card"><h3>Sales per day</h3>${barChart(daily.map((x) => ({ label: days.length > 14 ? new Date(x.d).getDate() : new Date(x.d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }), tip: `${fmtDate(x.d)}: ${money(x.v)}`, v: x.v })))}</div>`
    : `<div class="card"><h3>Sales by hour</h3>${barChart(hours.map((v, h) => ({ label: h % 3 === 0 ? `${h}h` : '', tip: `${h}:00–${h}:59: ${money(v)}`, v })).slice(6, 23))}</div>`}
    <div class="two-col">
      <div class="card"><h3>Best sellers</h3>
        <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Sales</th>${showProfit ? '<th class="r">Profit</th>' : ''}</tr></thead>
        <tbody>${top.slice(0, 15).map((p) => `<tr><td>${esc(p.name)}</td><td class="r">${qtyStr(Math.round(p.qty * 100) / 100)}</td><td class="r">${money(Math.round(p.rev))}</td>${showProfit ? `<td class="r ${p.profit < 0 ? 'red' : ''}">${money(Math.round(p.profit))}</td>` : ''}</tr>`).join('') || '<tr><td colspan="4" class="empty">No sales</td></tr>'}</tbody></table></div>
      </div>
      <div>
        <div class="card"><h3>Money received by method</h3>
          <div class="list">${Object.entries(methods).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="list-row"><span class="grow">${esc(methodLabel(k))}</span><b>${money(v)}</b></div>`).join('') || '<div class="muted">—</div>'}</div>
          <p class="muted small">"On account" is credit given, not cash received.</p></div>
        <div class="card"><h3>By category</h3>
          <div class="list">${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="list-row"><span class="grow">${esc(k)}</span><span class="bar-mini"><i style="width:${revenue ? Math.round((v / revenue) * 100) : 0}%"></i></span><b>${money(Math.round(v))}</b></div>`).join('') || '<div class="muted">—</div>'}</div></div>
        <div class="card"><h3>By cashier</h3>
          <div class="list">${Object.entries(cashiers).map(([k, v]) => `<div class="list-row"><span class="grow">${esc(k)}</span><span class="muted small">${v.n} sales</span><b>${money(v.total)}</b></div>`).join('') || '<div class="muted">—</div>'}</div></div>
        ${Object.keys(tills).length > 1 ? `<div class="card"><h3>By till</h3><div class="list">${Object.entries(tills).map(([k, v]) => `<div class="list-row"><span class="grow">${esc(k)}</span><span class="muted small">${v.n} sales</span><b>${money(v.total)}</b></div>`).join('')}</div></div>` : ''}
      </div>
    </div>`;
  $$('[data-p]', el).forEach((b) => b.onclick = () => { period = b.dataset.p; renderReports(el); });
  const f = $('#r-from', el), t = $('#r-to', el);
  if (f) { f.onchange = () => { custom.from = f.value; renderReports(el); }; t.onchange = () => { custom.to = t.value; renderReports(el); }; }
  $('#r-csv', el).onclick = () => {
    const rows = [['receipt', 'date', 'cashier', 'customer', 'items', 'total', 'discount', 'tax', 'payments', 'status']];
    for (const s of allSales.sort((a, b) => a.ts - b.ts)) {
      rows.push([s.no, fmtDateTime(s.ts), s.userName, s.customerName, s.lines.map((l) => `${l.qty}x ${l.name}`).join('; '), (s.total / 100).toFixed(2),
        (s.discount / 100).toFixed(2), ((s.tax || 0) / 100).toFixed(2), s.payments.map((p) => `${methodLabel(p.method)} ${p.currency} ${(p.amount / 100).toFixed(2)}`).join('; '), s.status]);
    }
    download(`sales-${isoDay(from)}-to-${isoDay(to)}.csv`, toCSV(rows), 'text/csv');
  };
}

// Single-series bar chart: one hue, thin rounded bars, 2px gaps, recessive grid, hover tooltips.
export function barChart(data) {
  const W = 640, H = 200, pad = { l: 44, r: 8, t: 10, b: 24 };
  const max = Math.max(1, ...data.map((d) => d.v));
  const nice = niceMax(max);
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const slot = iw / data.length;
  const bw = Math.max(2, Math.min(28, slot - 2));
  const ticks = [0, 0.5, 1].map((f) => nice * f);
  const bars = data.map((d, i) => {
    const h = (d.v / nice) * ih;
    const x = pad.l + i * slot + (slot - bw) / 2;
    const y = pad.t + ih - h;
    const r = Math.min(4, bw / 2, h);
    const path = h > 0 ? `M${x},${pad.t + ih} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${pad.t + ih} Z` : '';
    return `<g class="bar-g"><rect x="${pad.l + i * slot}" y="${pad.t}" width="${slot}" height="${ih}" fill="transparent"><title>${esc(d.tip)}</title></rect>
      ${path ? `<path d="${path}" class="bar"><title>${esc(d.tip)}</title></path>` : ''}
      ${d.label !== '' ? `<text x="${x + bw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${esc(d.label)}</text>` : ''}</g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Sales bar chart">
    ${ticks.map((t) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih - (t / nice) * ih}" y2="${pad.t + ih - (t / nice) * ih}" class="grid"/>
      <text x="${pad.l - 6}" y="${pad.t + ih - (t / nice) * ih + 4}" class="ax" text-anchor="end">${shortMoney(t)}</text>`).join('')}
    ${bars}</svg>`;
}
function niceMax(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
export function shortMoney(c) {
  const v = c / 100;
  return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : v.toFixed(0);
}
