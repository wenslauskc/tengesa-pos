import * as db from './db.js';
import { S, money, moneyIn, customerById, curs, baseCur, toBase, can } from './state.js';
import { $, $$, esc, uid, toast, modal, confirmBox, toCents, fmtDateTime, whatsappLink } from './util.js';
import { PAYMENT_METHODS } from './templates.js';

let root;
let q = '';
let filter = 'all';

export function renderCustomers(el) {
  root = el;
  const owing = S.customers.filter((c) => c.balance > 0);
  const totalOwed = owing.reduce((a, c) => a + c.balance, 0);
  const totalCredit = S.customers.filter((c) => c.balance < 0).reduce((a, c) => a - c.balance, 0);
  el.innerHTML = `
    <div class="page-head">
      <div class="actions"><button class="btn primary" id="c-add">+ New customer</button></div></div>
    <div class="cards">
      <div class="card stat"><div class="muted">Customers</div><div class="stat-v">${S.customers.length}</div></div>
      <div class="card stat warn"><div class="muted">Owed to you (debts)</div><div class="stat-v">${money(totalOwed)}</div><div class="muted small">${owing.length} customer(s)</div></div>
      <div class="card stat"><div class="muted">Store credit you hold</div><div class="stat-v">${money(totalCredit)}</div></div>
    </div>
    <div class="toolbar">
      <input class="input search" id="c-q" placeholder="Search name or phone" value="${esc(q)}">
      <div class="seg">${[['all', 'All'], ['owing', 'Owing'], ['credit', 'Has credit']].map(([k, v]) => `<button class="${filter === k ? 'on' : ''}" data-f="${k}">${v}</button>`).join('')}</div>
    </div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th class="r">Balance</th><th></th></tr></thead><tbody id="c-rows"></tbody></table></div>`;
  $('#c-add', el).onclick = () => editCustomer().then((c) => c && renderCustomers(root));
  $('#c-q', el).oninput = (e) => { q = e.target.value; rows(); };
  $$('[data-f]', el).forEach((b) => b.onclick = () => { filter = b.dataset.f; renderCustomers(root); });
  rows();
}

function rows() {
  const s = q.toLowerCase();
  const list = S.customers.filter((c) => (!s || c.name.toLowerCase().includes(s) || (c.phone || '').includes(s))
    && (filter === 'all' || (filter === 'owing' ? c.balance > 0 : c.balance < 0)));
  $('#c-rows', root).innerHTML = list.length ? list.map((c) => `
    <tr data-id="${c.id}" class="click">
      <td><b>${esc(c.name)}</b>${c.notes ? `<div class="muted small">${esc(c.notes)}</div>` : ''}</td>
      <td>${esc(c.phone || '')}</td>
      <td class="r">${balanceTag(c.balance)}</td>
      <td class="r">${c.balance > 0 && c.phone ? `<a class="btn small wa" target="_blank" href="${reminderLink(c)}" data-stop>Remind</a>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="empty">No customers found.</td></tr>';
  $$('#c-rows tr[data-id]', root).forEach((r) => r.onclick = () => customerDetail(r.dataset.id));
  $$('#c-rows [data-stop]', root).forEach((a) => a.onclick = (e) => e.stopPropagation());
}

export function balanceTag(b) {
  if (!b) return '<span class="muted">—</span>';
  return b > 0 ? `<span class="tag bad">Owes ${money(b)}</span>` : `<span class="tag good">Credit ${money(-b)}</span>`;
}
function reminderLink(c) {
  return whatsappLink(c.phone, `Hello ${c.name}, this is a friendly reminder from ${S.settings.bizName} that your account balance is ${money(c.balance)}. Thank you!`);
}

export function editCustomer(c = null) {
  return new Promise((resolve) => {
    let saved = null;
    const m = modal(`<div class="modal-head"><h3>${c && S.customers.includes(c) ? 'Edit customer' : 'New customer'}</h3></div>
      <form class="modal-body form">
        <label>Name *<input class="input" name="name" required value="${esc(c?.name || '')}" autofocus></label>
        <label>Phone (for WhatsApp)<input class="input" name="phone" type="tel" placeholder="0771234567" value="${esc(c?.phone || '')}"></label>
        <label>Notes<input class="input" name="notes" placeholder="e.g. works at the mine, pays month-end" value="${esc(c?.notes || '')}"></label>
        <label>Credit limit (${esc(baseCur().code)}, optional)<input class="input" name="limit" type="number" step="0.01" min="0" value="${c?.limit ? (c.limit / 100).toFixed(2) : ''}"></label>
        <details class="tax-more" ${c?.taxId || c?.vatNo ? 'open' : ''}><summary>Tax details (company buyers)</summary>
          <div class="row"><label class="grow">TIN<input class="input" name="taxId" value="${esc(c?.taxId || '')}"></label>
          <label class="grow">VAT number<input class="input" name="vatNo" value="${esc(c?.vatNo || '')}"></label></div>
          <label>Address<input class="input" name="address" value="${esc(c?.address || '')}"></label>
        </details>
      </form>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`,
    { onClose: () => resolve(saved) });
    const f = $('form', m.el);
    const go = async (e) => {
      e && e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return toast('Name is required', 'err');
      const obj = c || { id: uid('cu'), balance: 0, createdAt: Date.now() };
      Object.assign(obj, { name, phone: f.phone.value.trim(), notes: f.notes.value.trim(), limit: toCents(f.limit.value) || 0, taxId: f.taxId.value.trim(), vatNo: f.vatNo.value.trim(), address: f.address.value.trim() });
      await db.put('customers', obj);
      if (!c) { S.customers.push(obj); S.customers.sort((a, b) => a.name.localeCompare(b.name)); }
      saved = obj;
      m.close();
      toast('Customer saved');
    };
    f.onsubmit = go;
    $('[data-ok]', m.el).onclick = go;
  });
}

// Resolves with customer id, null (walk-in) or undefined (cancelled)
export function pickCustomer(currentId) {
  return new Promise((resolve) => {
    let result;
    const m = modal(`<div class="modal-head"><h3>Choose customer</h3></div>
      <div class="modal-body">
        <div class="row"><input class="input grow" id="pc-q" placeholder="Name or phone" autofocus><button class="btn primary" id="pc-new">+ New</button></div>
        <div class="list pick-list" id="pc-list"></div>
      </div>
      <div class="modal-foot">${currentId ? '<button class="btn" id="pc-walkin">Walk-in (no customer)</button>' : ''}<span class="spacer"></span><button class="btn" data-close>Cancel</button></div>`,
    { onClose: () => resolve(result) });
    const draw = () => {
      const s = $('#pc-q', m.el).value.toLowerCase();
      const list = S.customers.filter((c) => !s || c.name.toLowerCase().includes(s) || (c.phone || '').includes(s)).slice(0, 50);
      $('#pc-list', m.el).innerHTML = list.map((c) => `<button class="list-row pick ${c.id === currentId ? 'on' : ''}" data-id="${c.id}">
        <span class="grow"><b>${esc(c.name)}</b> <span class="muted small">${esc(c.phone || '')}</span></span>${balanceTag(c.balance)}</button>`).join('')
        || '<div class="empty small">No customers yet.</div>';
      $$('[data-id]', m.el).forEach((b) => b.onclick = () => { result = b.dataset.id; m.close(); });
    };
    $('#pc-q', m.el).oninput = draw;
    $('#pc-new', m.el).onclick = async () => {
      const c = await editCustomer({ id: uid('cu'), balance: 0, createdAt: Date.now(), name: $('#pc-q', m.el).value, phone: '' }).catch(() => null);
      if (c) {
        if (!S.customers.includes(c)) { S.customers.push(c); S.customers.sort((a, b) => a.name.localeCompare(b.name)); }
        result = c.id; m.close();
      }
    };
    const w = $('#pc-walkin', m.el);
    if (w) w.onclick = () => { result = null; m.close(); };
    draw();
  });
}

export async function customerDetail(id) {
  const c = customerById(id);
  if (!c) return;
  const txs = (await db.byIndex('custTx', 'customerId', id)).sort((a, b) => b.ts - a.ts);
  const sales = (await db.all('sales')).filter((s) => s.customerId === id).sort((a, b) => b.ts - a.ts);
  const spent = sales.filter((s) => s.status === 'done').reduce((a, s) => a + s.total, 0);
  const m = modal(`<div class="modal-head"><h3>${esc(c.name)}</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body">
      <div class="cards">
        <div class="card stat ${c.balance > 0 ? 'warn' : ''}"><div class="muted">Balance</div><div class="stat-v">${c.balance > 0 ? 'Owes ' + money(c.balance) : c.balance < 0 ? 'Credit ' + money(-c.balance) : money(0)}</div>${c.limit ? `<div class="muted small">Limit ${money(c.limit)}</div>` : ''}</div>
        <div class="card stat"><div class="muted">Total bought</div><div class="stat-v">${money(spent)}</div><div class="muted small">${sales.length} visit(s)</div></div>
      </div>
      <div class="muted">${esc(c.phone || 'No phone')} ${c.notes ? '· ' + esc(c.notes) : ''}</div>
      <div class="btn-row">
        <button class="btn primary" data-pay><i data-i="banknote"></i>Receive payment</button>
        <button class="btn" data-adj>± Adjust balance</button>
        ${c.phone ? `<a class="btn wa" target="_blank" href="${c.balance > 0 ? reminderLink(c) : whatsappLink(c.phone, `Hello ${c.name}, `)}">WhatsApp</a>` : ''}
        <button class="btn" data-edit><i data-i="pencil"></i>Edit</button>
        ${can('customers') && !c.balance ? '<button class="btn danger-ghost" data-del>Delete</button>' : ''}
      </div>
      <h4>Account history</h4>
      <div class="list">${txs.length ? txs.slice(0, 100).map((t) => `
        <div class="list-row"><div class="grow">${esc(t.note || t.type)}<div class="muted small">${fmtDateTime(t.ts)} · ${esc(t.userName || '')}</div></div>
        <b class="${t.amount > 0 ? 'red' : 'green'}">${t.amount > 0 ? '+' : '−'}${money(Math.abs(t.amount))}</b></div>`).join('') : '<div class="muted small">No account activity yet.</div>'}</div>
    </div>`, { wide: true });
  const refresh = () => { m.close(); customerDetail(id); if (root && root.isConnected) renderCustomers(root); };
  $('[data-pay]', m.el).onclick = async () => { if (await receivePayment(c)) refresh(); };
  $('[data-adj]', m.el).onclick = async () => { if (await adjustBalance(c)) refresh(); };
  $('[data-edit]', m.el).onclick = async () => { if (await editCustomer(c)) refresh(); };
  const d = $('[data-del]', m.el);
  if (d) d.onclick = async () => {
    if (!(await confirmBox(`Delete ${c.name}?`, { danger: true, ok: 'Delete' }))) return;
    await db.del('customers', c.id);
    S.customers = S.customers.filter((x) => x !== c);
    m.close();
    if (root && root.isConnected) renderCustomers(root);
  };
}

function receivePayment(c) {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal(`<div class="modal-head"><h3>Payment from ${esc(c.name)}</h3></div>
      <form class="modal-body form">
        ${c.balance > 0 ? `<p>Owes <b>${money(c.balance)}</b></p>` : '<p class="muted">No debt. Payment becomes store credit.</p>'}
        <div class="row">
          <label class="grow">Amount<input class="input big" name="amt" type="number" step="0.01" min="0" required autofocus value="${c.balance > 0 ? (c.balance / 100).toFixed(2) : ''}"></label>
          <label>Currency<select class="input big" name="cur">${curs().map((x) => `<option>${esc(x.code)}</option>`).join('')}</select></label>
        </div>
        <label>Method<select class="input" name="method">${PAYMENT_METHODS.filter((p) => !['account', 'storecredit'].includes(p.id)).map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></label>
        <label>Note<input class="input" name="note" placeholder="optional"></label>
      </form>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save payment</button></div>`,
    { onClose: () => resolve(ok) });
    const f = $('form', m.el);
    f.cur.onchange = () => {
      if (c.balance > 0) f.amt.value = (Math.round(c.balance * S.settings.currencies.find((x) => x.code === f.cur.value).rate) / 100).toFixed(2);
    };
    const go = async (e) => {
      e && e.preventDefault();
      const amount = toCents(f.amt.value);
      if (amount <= 0) return toast('Enter the amount', 'err');
      const base = toBase(amount, f.cur.value);
      c.balance = (c.balance || 0) - base;
      const t = { id: uid('c'), customerId: c.id, ts: Date.now(), type: 'payment', amount: -base, method: f.method.value, currency: f.cur.value, curAmount: amount,
        note: `Payment ${moneyIn(amount, f.cur.value)} (${PAYMENT_METHODS.find((p) => p.id === f.method.value).label})${f.note.value ? ' - ' + f.note.value : ''}`, userName: S.user.name };
      await db.tx(['customers', 'custTx'], (w) => { w.put('customers', c, { local: true }); w.put('custTx', t); });
      ok = true;
      m.close();
      toast('Payment recorded');
    };
    f.onsubmit = go;
    $('[data-ok]', m.el).onclick = go;
  });
}

function adjustBalance(c) {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal(`<div class="modal-head"><h3>Adjust balance</h3></div>
      <form class="modal-body form">
        <div class="seg"><button type="button" class="on" data-dir="1">They owe more (+)</button><button type="button" data-dir="-1">Give credit (−)</button></div>
        <label>Amount (${esc(baseCur().code)})<input class="input big" name="amt" type="number" step="0.01" min="0" required autofocus></label>
        <label>Reason<input class="input" name="note" placeholder="e.g. old debt from notebook" required></label>
      </form>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`,
    { onClose: () => resolve(ok) });
    let dir = 1;
    $$('[data-dir]', m.el).forEach((b) => b.onclick = () => { dir = Number(b.dataset.dir); $$('[data-dir]', m.el).forEach((x) => x.classList.toggle('on', x === b)); });
    const f = $('form', m.el);
    const go = async (e) => {
      e && e.preventDefault();
      const amt = toCents(f.amt.value) * dir;
      if (!amt) return toast('Enter the amount', 'err');
      c.balance = (c.balance || 0) + amt;
      const t = { id: uid('c'), customerId: c.id, ts: Date.now(), type: 'adjust', amount: amt, note: f.note.value.trim() || 'Adjustment', userName: S.user.name };
      await db.tx(['customers', 'custTx'], (w) => { w.put('customers', c, { local: true }); w.put('custTx', t); });
      ok = true;
      m.close();
    };
    f.onsubmit = go;
    $('[data-ok]', m.el).onclick = go;
  });
}
