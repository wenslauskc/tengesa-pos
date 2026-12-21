// Back-office home: how the shop is doing today, what needs attention, and quick actions.
import * as db from './db.js';
import { S, money, can, isLow, customerById } from './state.js';
import { $, $$, esc, startOfDay, DAY, fmtTime, fmtDate } from './util.js';
import { barChart } from './reports.js';
import { addExpense, saleDetail } from './views.js';
import { editProduct, receiveStock } from './inventory.js';
import { printLabels } from './codes.js';
import { giveCodes } from './inventory.js';
import { qtyStr } from './receipt.js';

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);

function profitOf(s) {
  const cost = s.lines.reduce((a, l) => a + Math.round(l.qty * (l.cost || 0)), 0);
  return s.total - (s.tax || 0) - cost;
}

export async function renderHome(el) {
  const now = Date.now();
  const today = startOfDay();
  const weekStart = today - 6 * DAY;
  const [recent, exps] = await Promise.all([db.range('sales', 'ts', weekStart - DAY, now), db.range('expenses', 'ts', today, now)]);
  const done = recent.filter((s) => s.status === 'done');
  const todays = done.filter((s) => s.ts >= today);
  const ySame = done.filter((s) => s.ts >= today - DAY && s.ts <= now - DAY); // yesterday up to this time
  const sum = (l, f) => l.reduce((a, s) => a + f(s), 0);
  const rev = sum(todays, (s) => s.total), revY = sum(ySame, (s) => s.total);
  const profit = sum(todays, profitOf) - sum(exps, (e) => e.amount);
  const avg = todays.length ? Math.round(rev / todays.length) : 0;
  const owed = S.customers.filter((c) => c.balance > 0);
  const owedTotal = owed.reduce((a, c) => a + c.balance, 0);
  const low = S.products.filter((p) => p.active !== false && isLow(p)).sort((a, b) => a.stock - b.stock);
  const refunds = recent.filter((s) => s.status === 'refunded' && s.refundedAt >= today).length;
  const approvals = todays.reduce((a, s) => a + (s.approvals || []).length, 0);

  // hourly (today) and daily (last 7 days)
  const hours = new Array(24).fill(0);
  todays.forEach((s) => { hours[new Date(s.ts).getHours()] += s.total; });
  const busy = hours.map((v, h) => (v ? h : null)).filter((h) => h !== null);
  const h0 = Math.min(7, ...busy), h1 = Math.max(18, ...busy);
  const hourData = hours.slice(h0, h1 + 1).map((v, i) => ({ v, label: (h0 + i) % 3 === 0 ? `${h0 + i}h` : '', tip: `${h0 + i}:00–${h0 + i + 1}:00 · ${money(v)}` }));
  const days = Array.from({ length: 7 }, (_, i) => weekStart + i * DAY);
  const dayData = days.map((d) => {
    const v = sum(done.filter((s) => s.ts >= d && s.ts < d + DAY), (s) => s.total);
    const name = d === today ? 'Today' : new Date(d).toLocaleDateString('en-GB', { weekday: 'short' });
    return { v, label: name, tip: `${fmtDate(d)} · ${money(v)}` };
  });

  // best sellers today
  const prod = {};
  for (const s of todays) for (const l of s.lines) {
    const k = l.pid || l.name;
    const p = prod[k] || (prod[k] = { name: l.name, qty: 0, rev: 0 });
    p.qty += l.qty; p.rev += Math.round(l.qty * l.price) - (l.disc || 0);
  }
  const top = Object.values(prod).sort((a, b) => b.rev - a.rev).slice(0, 5);
  const topMax = Math.max(1, ...top.map((t) => t.rev));
  const last = [...recent].sort((a, b) => b.ts - a.ts).slice(0, 6);

  const trend = (a, b) => {
    const p = pct(a, b);
    if (p === null) return '<span class="muted small">no sales this time yesterday</span>';
    return `<span class="trend ${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span> <span class="muted small">vs this time yesterday</span>`;
  };
  const actions = [
    ['sell', '<i data-i="shopping-cart"></i>', 'New sale', true],
    ['expense', '<i data-i="wallet"></i>', 'Add expense', can('expenses')],
    ['product', '<i data-i="package"></i>', 'Add product', can('products')],
    ['receive', '<i data-i="truck"></i>', 'Receive stock', can('stock')],
    ['labels', '<i data-i="tag"></i>', 'Barcode labels', can('products')],
    ['cashup', '<i data-i="hand-coins"></i>', 'Cash-up', can('cashup')],
  ].filter((a) => a[3]);

  el.innerHTML = `
  <div class="home">
    <div class="home-hero">
      <div>
        <div class="muted">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h2>${greet()}, ${esc(S.user.name.split(' ')[0])}</h2>
      </div>
      <div class="quick">${actions.map(([k, i, l]) => `<button class="quick-btn" data-q="${k}"><span>${i}</span>${l}</button>`).join('')}</div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-ico"><i data-i="banknote"></i></div><div class="kpi-l">Sales today</div><div class="kpi-v" data-money="${rev}">${money(rev)}</div><div>${trend(rev, revY)}</div></div>
      <div class="kpi"><div class="kpi-ico green"><i data-i="trending-up"></i></div><div class="kpi-l">Profit today</div><div class="kpi-v ${profit < 0 ? 'red' : ''}" data-money="${profit}">${money(profit)}</div><div class="muted small">after costs${exps.length ? ' and today\'s expenses' : ''}</div></div>
      <div class="kpi"><div class="kpi-ico violet"><i data-i="users"></i></div><div class="kpi-l">Customers served</div><div class="kpi-v">${todays.length}</div><div class="muted small">average sale ${money(avg)}</div></div>
      <div class="kpi"><div class="kpi-ico amber"><i data-i="notebook-pen"></i></div><div class="kpi-l">Owed to you</div><div class="kpi-v" data-money="${owedTotal}">${money(owedTotal)}</div><div class="muted small">${owed.length} customer(s) on credit</div></div>
    </div>

    <div class="home-grid">
      <div class="card span2">
        <div class="card-head"><h3>Today by hour</h3><span class="muted small">${money(rev)} · ${todays.length} sale(s)</span></div>
        ${rev ? barChart(hourData) : '<div class="empty small">No sales yet today. They show here as they happen.</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>Needs attention</h3></div>
        <div class="attn">
          ${low.length ? `<a class="attn-row warn" href="#stock"><b>${low.length}</b> item(s) low or out of stock</a>` : '<div class="attn-row ok"><i data-i="check"></i>Stock levels look fine</div>'}
          ${owed.length ? `<a class="attn-row" href="#customers"><b>${money(owedTotal)}</b> owed by ${owed.length} customer(s)</a>` : ''}
          ${refunds ? `<a class="attn-row warn" href="#sales"><b>${refunds}</b> refund(s) today</a>` : ''}
          ${approvals ? `<a class="attn-row" href="#sales"><b>${approvals}</b> manager approval(s) today</a>` : ''}
          ${!S.products.some((p) => p.code || p.barcode) && can('products') ? '<button class="attn-row" data-q="codes"><i data-i="hash"></i>Give your products codes for quick selling</button>' : ''}
        </div>
      </div>
      <div class="card span2">
        <div class="card-head"><h3>Last 7 days</h3><span class="muted small">${money(sum(dayData, (d) => d.v))}</span></div>
        ${barChart(dayData)}
      </div>
      <div class="card">
        <div class="card-head"><h3>Best sellers today</h3></div>
        ${top.length ? top.map((t) => `<div class="bar-row"><span class="grow">${esc(t.name)} <span class="muted small">× ${qtyStr(Math.round(t.qty * 1000) / 1000)}</span></span><b>${money(t.rev)}</b><div class="bar-track"><i style="width:${Math.round((t.rev / topMax) * 100)}%"></i></div></div>`).join('') : '<div class="empty small">Nothing sold yet today</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>Low stock</h3>${low.length ? '<a href="#stock" class="small">See all</a>' : ''}</div>
        ${low.length ? `<div class="list">${low.slice(0, 6).map((p) => `<div class="list-row"><span class="grow">${esc(p.name)}${p.code ? ` <span class="code-pill">${esc(p.code)}</span>` : ''}</span><span class="tag ${p.stock <= 0 ? 'bad' : 'warn'}">${p.stock <= 0 ? 'Out' : qtyStr(p.stock) + ' left'}</span></div>`).join('')}</div>` : '<div class="empty small">All good</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>Who owes most</h3>${owed.length ? '<a href="#customers" class="small">Credit book</a>' : ''}</div>
        ${owed.length ? `<div class="list">${[...owed].sort((a, b) => b.balance - a.balance).slice(0, 5).map((c) => `<div class="list-row"><span class="avatar small">${esc(c.name[0] || '?')}</span><span class="grow">${esc(c.name)}</span><b class="red">${money(c.balance)}</b></div>`).join('')}</div>` : '<div class="empty small">Nobody owes you money</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>Latest sales</h3><a href="#sales" class="small">All sales</a></div>
        ${last.length ? `<div class="list">${last.map((s) => `<button class="list-row pick" data-sale="${s.id}"><span class="grow"><b>${money(s.total)}</b> <span class="muted small">${esc(s.lines.map((l) => l.name).join(', ')).slice(0, 60)}</span><div class="muted small">${fmtTime(s.ts)} · ${esc(s.userName)}${s.customerName ? ' · ' + esc(s.customerName) : ''}</div></span>${s.status === 'refunded' ? '<span class="tag bad">refunded</span>' : (s.approvals || []).length ? '<span class="tag"><i data-i="lock-keyhole"></i></span>' : ''}</button>`).join('')}</div>` : '<div class="empty small">No sales yet</div>'}
      </div>
    </div>
  </div>`;

  // numbers count up when the page opens
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const els = $$('[data-money]', el).filter((x) => Number(x.dataset.money));
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
      els.forEach((x) => { x.textContent = money(Math.round(Number(x.dataset.money) * e)); });
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const rerender = () => renderHome(el);
  $$('[data-q]', el).forEach((b) => b.onclick = async () => {
    const k = b.dataset.q;
    if (k === 'sell') location.hash = '#sell';
    if (k === 'cashup') location.hash = '#cashup';
    if (k === 'expense') addExpense(rerender);
    if (k === 'product') editProduct();
    if (k === 'receive') receiveStock(rerender);
    if (k === 'labels') printLabels(null, { onCodes: giveCodes });
    if (k === 'codes') { if (await giveCodes()) rerender(); }
  });
  $$('[data-sale]', el).forEach((b) => b.onclick = () => saleDetail(recent.find((s) => s.id === b.dataset.sale), rerender));
}

export { customerById };
