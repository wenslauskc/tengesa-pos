import * as db from './db.js';
import { S, money, productById, isLow, categories, baseCur, can } from './state.js';
import { $, $$, esc, uid, toast, modal, confirmBox, promptBox, toCents, fmtDateTime, download, toCSV, parseCSV, whatsappLink, isoDay, safeImg, shrinkImage } from './util.js';
import { qtyStr } from './receipt.js';
import { nextCode, codeClash, CODE_OK, printLabels } from './codes.js';

const UNITS = ['each', 'kg', 'g', 'litre', 'metre', 'pack', 'bag', 'box', 'pair', 'dozen', 'plate', 'length', 'load', 'page'];
let root;
let pq = '';
let pcat = 'All';

// ------------------------------------------------------------------ PRODUCTS
export function renderProducts(el) {
  root = el;
  el.innerHTML = `
    <div class="page-head"><p class="page-hint">Everything you sell, with prices, codes and stock.</p>
      <div class="actions">
        <button class="btn" id="p-labels"><i data-i="tag"></i>Barcode labels</button>
        <button class="btn" id="p-codes"><i data-i="hash"></i>Give codes</button>
        <button class="btn" id="p-price"><i data-i="trending-up"></i>Raise prices %</button>
        <button class="btn" id="p-import">Import CSV</button>
        <button class="btn" id="p-export">Export CSV</button>
        <button class="btn primary" id="p-add">+ Add product</button>
      </div></div>
    <div class="toolbar">
      <input class="input search" id="p-q" placeholder="Search name, code, barcode, category" value="${esc(pq)}">
      <select class="input" id="p-cat"><option>All</option>${categories().map((c) => `<option ${c === pcat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    </div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>Code</th><th>Name</th><th class="hide-sm">Category</th><th class="r">Price</th>${can('reports') ? '<th class="r hide-sm">Cost</th><th class="r hide-sm">Margin</th>' : ''}<th class="r">Stock</th></tr></thead>
      <tbody id="p-rows"></tbody></table></div>
    <input type="file" id="p-file" accept=".csv,text/csv" hidden>`;
  $('#p-q', el).oninput = (e) => { pq = e.target.value; rows(); };
  $('#p-cat', el).onchange = (e) => { pcat = e.target.value; rows(); };
  $('#p-add', el).onclick = () => editProduct();
  $('#p-export', el).onclick = exportCSV;
  $('#p-import', el).onclick = () => $('#p-file', el).click();
  $('#p-file', el).onchange = (e) => importCSV(e.target.files[0]);
  $('#p-price', el).onclick = raisePrices;
  $('#p-codes', el).onclick = async () => { if (await giveCodes()) rows(); };
  $('#p-labels', el).onclick = () => printLabels(null, { onCodes: giveCodes });
  rows();
}

function rows() {
  const s = pq.toLowerCase();
  const list = S.products.filter((p) => (pcat === 'All' || (p.category || 'General') === pcat)
    && (!s || p.name.toLowerCase().includes(s) || (p.barcode || '').toLowerCase().includes(s) || (p.code || '').toLowerCase().includes(s) || (p.category || '').toLowerCase().includes(s)));
  const showCost = can('reports');
  $('#p-rows', root).innerHTML = list.length ? list.map((p) => {
    const margin = p.price ? Math.round(((p.price - (p.cost || 0)) / p.price) * 100) : 0;
    return `<tr class="click ${p.active === false ? 'inactive' : ''}" data-id="${p.id}">
      <td>${p.code ? `<span class="code-pill">${esc(p.code)}</span>` : '<span class="muted small">—</span>'}</td>
      <td><span class="p-name">${safeImg(p.img) ? `<img class="p-thumb" src="${safeImg(p.img)}" alt="">` : ''}<span><b>${esc(p.name)}</b>${p.barcode ? `<div class="muted small">▥ ${esc(p.barcode)}</div>` : ''}${p.active === false ? ' <span class="tag">hidden</span>' : ''}</span></span></td>
      <td class="hide-sm">${esc(p.category || 'General')}</td>
      <td class="r">${money(p.price)}${p.unit !== 'each' ? `<span class="muted small">/${esc(p.unit)}</span>` : ''}</td>
      ${showCost ? `<td class="r hide-sm">${money(p.cost || 0)}</td><td class="r hide-sm ${margin < 10 ? 'red' : ''}">${margin}%</td>` : ''}
      <td class="r">${p.trackStock ? `<span class="tag ${p.stock <= 0 ? 'bad' : isLow(p) ? 'warn' : 'good'}">${qtyStr(p.stock)}</span>` : '<span class="muted small">service</span>'}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="7" class="empty">No products. Tap “+ Add product”.</td></tr>`;
  $$('#p-rows tr[data-id]', root).forEach((r) => r.onclick = () => editProduct(productById(r.dataset.id)));
}

export function editProduct(p = null) {
  const isNew = !p;
  const cats = categories();
  const m = modal(`<div class="modal-head"><h3>${isNew ? 'Add product' : 'Edit product'}</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <form class="modal-body form">
      <div class="photo-row">
        <div class="photo-box" id="ph-box" title="Product photo"></div>
        <div class="photo-side"><b>Photo</b> <span class="muted small">(optional)</span>
          <p class="muted small">Helps staff find items fast. On a phone you can take the picture straight away.</p>
          <div class="btn-row" style="margin:.4rem 0 0"><button type="button" class="btn small" id="ph-add"><i data-i="upload"></i><span id="ph-add-t">Add photo</span></button><button type="button" class="btn small ghost" id="ph-rm" hidden><i data-i="trash-2"></i>Remove</button></div>
          <input type="file" id="ph-file" accept="image/*" hidden>
        </div>
      </div>
      <label>Name *<input class="input" name="name" required value="${esc(p?.name || '')}" autofocus></label>
      <div class="row">
        <label class="grow">Selling price (${esc(baseCur().code)}) *<input class="input big" name="price" type="number" step="0.01" min="0" inputmode="decimal" required value="${p ? (p.price / 100).toFixed(2) : ''}"></label>
        <label class="grow">Cost price<input class="input big" name="cost" type="number" step="0.01" min="0" inputmode="decimal" value="${p?.cost ? (p.cost / 100).toFixed(2) : ''}" placeholder="what you pay"></label>
      </div>
      <div class="row">
        <label class="grow">Category<input class="input" name="category" list="cat-list" value="${esc(p?.category || '')}" placeholder="e.g. Groceries"></label>
        <label>Unit<select class="input" name="unit">${UNITS.map((u) => `<option ${u === (p?.unit || 'each') ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      </div>
      <datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row">
        <label class="grow">Product code<span class="code-field"><input class="input mono" name="code" value="${esc(p?.code || '')}" placeholder="e.g. BAK-001 or your own" maxlength="32"><button type="button" class="btn small" data-gen title="Suggest the next free code">Suggest</button></span></label>
        <label class="grow">Barcode on the packet<input class="input mono" name="barcode" value="${esc(p?.barcode || '')}" placeholder="scan it here (optional)"></label>
      </div>
      <p class="muted small field-hint">Type the code (or scan the barcode) on the Sell screen to add the item. Type <b>3*CODE</b> to add three. No barcode? Print your own labels from <b><i data-i="tag"></i>Barcode labels</b>.</p>
      <label class="check"><input type="checkbox" name="trackStock" ${p ? (p.trackStock ? 'checked' : '') : 'checked'}> Track stock (untick for services)</label>
      <div class="row" id="stock-fields">
        <label class="grow">${isNew ? 'Opening stock' : 'Stock on hand'}<input class="input" name="stock" type="number" step="any" value="${p ? p.stock : ''}" ${isNew ? '' : 'disabled'} placeholder="0"></label>
        <label class="grow">Low-stock alert at<input class="input" name="lowStock" type="number" step="any" min="0" value="${p?.lowStock ?? ''}" placeholder="${S.settings.lowStockDefault}"></label>
      </div>
      ${!isNew ? '<p class="muted small">To change stock, use the Stock page (receive / adjust) so there is a record.</p>' : ''}
      <label class="check"><input type="checkbox" name="active" ${p?.active === false ? '' : 'checked'}> Show on sell screen</label>
    </form>
    <div class="modal-foot">${!isNew ? '<button class="btn danger-ghost" data-del>Delete</button>' : ''}<span class="spacer"></span>
      <button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`, { wide: true });
  const f = $('form', m.el);
  // photo (optional)
  let img = safeImg(p?.img);
  const showPhoto = () => {
    $('#ph-box', m.el).innerHTML = img ? `<img src="${img}" alt="">` : `<span>${esc((f.name.value || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?')}</span>`;
    $('#ph-add-t', m.el).textContent = img ? 'Change photo' : 'Add photo';
    $('#ph-rm', m.el).hidden = !img;
  };
  showPhoto();
  f.name.addEventListener('input', () => { if (!img) showPhoto(); });
  $('#ph-add', m.el).onclick = () => $('#ph-file', m.el).click();
  $('#ph-box', m.el).onclick = () => $('#ph-file', m.el).click();
  $('#ph-rm', m.el).onclick = () => { img = ''; showPhoto(); };
  $('#ph-file', m.el).onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { img = await shrinkImage(file); showPhoto(); } catch (err) { toast(err.message, 'err'); }
  };
  const tog = () => { $('#stock-fields', m.el).style.display = f.trackStock.checked ? '' : 'none'; };
  f.trackStock.onchange = tog; tog();
  $('[data-gen]', m.el).onclick = () => {
    const c = nextCode(f.category.value.trim() || 'General');
    if (!c) return toast('Code suggestions are off (Settings → Receipt & Till)', 'err');
    f.code.value = c;
  };
  if (isNew && S.settings.codePrefix !== 'off') f.category.addEventListener('change', () => { if (!f.code.value || f.code.dataset.auto) { f.code.value = nextCode(f.category.value.trim() || 'General'); f.code.dataset.auto = '1'; } });
  f.code.addEventListener('input', () => { delete f.code.dataset.auto; });
  const save = async (e) => {
    e && e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return toast('Enter a name', 'err');
    if (f.price.value === '') return toast('Enter a selling price', 'err');
    const bc = f.barcode.value.trim();
    const code = f.code.value.trim().toUpperCase();
    if (code && !CODE_OK.test(code)) return toast('Codes can use letters, numbers and - _ . / only', 'err');
    if (code && bc && code.toLowerCase() === bc.toLowerCase()) return toast('Code and barcode are the same — leave one empty', 'err');
    for (const v of [code, bc]) { const other = codeClash(v, p); if (other) return toast(`“${v}” is already used by ${other.name}`, 'err'); }
    const obj = p || { id: uid('p'), createdAt: Date.now(), stock: 0 };
    const opening = isNew ? parseFloat(f.stock.value) || 0 : 0;
    Object.assign(obj, {
      name, price: toCents(f.price.value), cost: toCents(f.cost.value), category: f.category.value.trim() || 'General',
      unit: f.unit.value, barcode: bc, code, trackStock: f.trackStock.checked,
      lowStock: f.lowStock.value === '' ? null : parseFloat(f.lowStock.value), active: f.active.checked, updatedAt: Date.now(),
    });
    if (img) obj.img = img; else delete obj.img;
    if (isNew) obj.stock = opening;
    await db.tx(['products', 'stockMoves'], (w) => {
      w.put('products', obj);
      if (isNew && opening && obj.trackStock) w.put('stockMoves', { id: uid('m'), ts: Date.now(), productId: obj.id, name, qty: opening, type: 'opening', userName: S.user.name, after: opening });
    });
    if (isNew) S.products.push(obj);
    S.products.sort((a, b) => a.name.localeCompare(b.name));
    m.close();
    toast('Saved');
    if (root && root.isConnected) renderProducts(root);
  };
  f.onsubmit = save;
  $('[data-ok]', m.el).onclick = save;
  const d = $('[data-del]', m.el);
  if (d) d.onclick = async () => {
    if (!(await confirmBox(`Delete “${p.name}”? Past sales keep their records.`, { danger: true, ok: 'Delete' }))) return;
    await db.del('products', p.id);
    S.products = S.products.filter((x) => x !== p);
    m.close();
    renderProducts(root);
  };
}

async function raisePrices() {
  const m = modal(`<div class="modal-head"><h3>Change prices by %</h3></div>
    <form class="modal-body form">
      <p class="muted">Useful when suppliers raise prices. Negative numbers lower prices.</p>
      <div class="row">
        <label class="grow">Percent<input class="input big" name="pct" type="number" step="0.1" required autofocus placeholder="e.g. 10"></label>
        <label class="grow">Category<select class="input big" name="cat"><option>All</option>${categories().map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
      </div>
      <label>Round to nearest<select class="input" name="round"><option value="1">0.01</option><option value="5">0.05</option><option value="10" selected>0.10</option><option value="50">0.50</option></select></label>
      <label class="check"><input type="checkbox" name="cost"> Also change cost prices</label>
    </form>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Apply</button></div>`);
  const f = $('form', m.el);
  const go = async (e) => {
    e && e.preventDefault();
    const pct = parseFloat(f.pct.value);
    if (!pct) return toast('Enter a percent', 'err');
    const r = Number(f.round.value);
    const list = S.products.filter((p) => f.cat.value === 'All' || p.category === f.cat.value);
    if (!(await confirmBox(`Change ${list.length} price(s) by ${pct}%?`))) return;
    await db.tx(['products'], (w) => {
      for (const p of list) {
        p.price = Math.max(0, Math.round((p.price * (1 + pct / 100)) / r) * r);
        if (f.cost.checked) p.cost = Math.max(0, Math.round((p.cost || 0) * (1 + pct / 100)));
        w.put('products', p);
      }
    });
    m.close();
    toast(`Updated ${list.length} prices`);
    renderProducts(root);
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
}

function exportCSV() {
  const rowsOut = [['code', 'name', 'category', 'price', 'cost', 'unit', 'barcode', 'track_stock', 'stock', 'low_stock']];
  for (const p of S.products) rowsOut.push([p.code || '', p.name, p.category, (p.price / 100).toFixed(2), ((p.cost || 0) / 100).toFixed(2), p.unit, p.barcode || '', p.trackStock ? 'yes' : 'no', p.stock, p.lowStock ?? '']);
  download(`products-${isoDay(Date.now())}.csv`, toCSV(rowsOut), 'text/csv');
}

async function importCSV(file) {
  if (!file) return;
  const rowsIn = parseCSV(await file.text());
  const head = (rowsIn.shift() || []).map((h) => h.trim().toLowerCase());
  const ix = (n) => head.indexOf(n);
  if (ix('name') < 0 || ix('price') < 0) return toast('CSV needs at least "name" and "price" columns', 'err');
  let added = 0, updated = 0;
  await db.tx(['products', 'stockMoves'], (w) => {
    for (const r of rowsIn) {
      const name = (r[ix('name')] || '').trim();
      if (!name) continue;
      const bc = ix('barcode') >= 0 ? (r[ix('barcode')] || '').trim() : '';
      const code = ix('code') >= 0 ? (r[ix('code')] || '').trim().toUpperCase() : '';
      let p = S.products.find((x) => (code && (x.code || '').toUpperCase() === code)) || S.products.find((x) => (bc && x.barcode === bc) || x.name.toLowerCase() === name.toLowerCase());
      const isNew = !p;
      if (!p) p = { id: uid('p'), createdAt: Date.now(), stock: 0, active: true };
      const val = (n, d) => (ix(n) >= 0 && r[ix(n)] !== undefined && r[ix(n)] !== '' ? r[ix(n)] : d);
      Object.assign(p, {
        name, price: toCents(val('price', 0)), cost: toCents(val('cost', (p.cost || 0) / 100)), category: val('category', p.category || 'General'),
        unit: val('unit', p.unit || 'each'), barcode: bc || p.barcode || '', code: (code && CODE_OK.test(code) && !codeClash(code, p) ? code : p.code) || '',
        trackStock: String(val('track_stock', p.trackStock === false ? 'no' : 'yes')).toLowerCase().startsWith('y'),
      });
      if (isNew) p.stock = parseFloat(val('stock', 0)) || 0;
      if (ix('low_stock') >= 0 && r[ix('low_stock')] !== '') p.lowStock = parseFloat(r[ix('low_stock')]);
      w.put('products', p);
      if (isNew && p.trackStock && p.stock) w.put('stockMoves', { id: uid('m'), ts: Date.now(), productId: p.id, name: p.name, qty: p.stock, type: 'opening', userName: S.user.name, after: p.stock });
      if (isNew) { S.products.push(p); added++; } else updated++;
    }
  });
  S.products.sort((a, b) => a.name.localeCompare(b.name));
  toast(`Imported: ${added} new, ${updated} updated`);
  renderProducts(root);
}

// Give every product without a code the next free one.
export async function giveCodes() {
  const list = S.products.filter((p) => !p.code);
  if (!list.length) { toast('Every product already has a code'); return false; }
  if (S.settings.codePrefix === 'off') { toast('Code suggestions are off (Settings → Receipt & Till)', 'err'); return false; }
  const sample = S.settings.codePrefix === 'num' ? '1001, 1002…' : 'BAK-001, DAI-001…';
  if (!(await confirmBox(`Give ${list.length} product(s) a code (like ${sample})? Products that already have a code keep it.`, { ok: 'Give codes' }))) return false;
  const taken = new Set(S.products.flatMap((p) => [p.code, p.barcode]).filter(Boolean).map((c) => c.toUpperCase()));
  await db.tx(['products'], (w) => {
    for (const p of [...list].sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))) {
      p.code = nextCode(p.category || 'General', taken);
      taken.add(p.code);
      w.put('products', p);
    }
  });
  toast(`${list.length} code(s) added`);
  return true;
}

// ------------------------------------------------------------------ STOCK
export async function renderStock(el) {
  root = el;
  const tracked = S.products.filter((p) => p.trackStock);
  const low = tracked.filter((p) => isLow(p)).sort((a, b) => a.stock - b.stock);
  const valueCost = tracked.reduce((a, p) => a + Math.max(0, p.stock) * (p.cost || 0), 0);
  const valueSell = tracked.reduce((a, p) => a + Math.max(0, p.stock) * p.price, 0);
  const moves = (await db.all('stockMoves')).sort((a, b) => b.ts - a.ts).slice(0, 150);
  el.innerHTML = `
    <div class="page-head"><p class="page-hint">Receive new stock, count what is on the shelf and fix mistakes.</p>
      <div class="actions">
        <button class="btn primary" id="s-recv"><i data-i="package"></i>Receive stock</button>
        <button class="btn" id="s-adj">± Adjust / write-off</button>
        <button class="btn" id="s-take"><i data-i="clipboard-list"></i>Stock take</button>
      </div></div>
    <div class="cards">
      <div class="card stat"><div class="muted">Stock value (cost)</div><div class="stat-v">${money(Math.round(valueCost))}</div></div>
      <div class="card stat"><div class="muted">Stock value (selling)</div><div class="stat-v">${money(Math.round(valueSell))}</div><div class="muted small">Potential profit ${money(Math.round(valueSell - valueCost))}</div></div>
      <div class="card stat ${low.length ? 'warn' : ''}"><div class="muted">Low / out of stock</div><div class="stat-v">${low.length}</div></div>
    </div>
    <div class="two-col">
      <div class="card">
        <div class="card-head"><h3>Needs re-ordering</h3>${low.length ? '<button class="btn small wa" id="s-order">Send order list</button>' : ''}</div>
        <div class="list">${low.length ? low.map((p) => `<div class="list-row"><span class="grow">${esc(p.name)}</span><span class="tag ${p.stock <= 0 ? 'bad' : 'warn'}">${qtyStr(p.stock)} ${esc(p.unit !== 'each' ? p.unit : '')}</span></div>`).join('') : '<div class="muted">All stock levels are fine <i data-i="thumbs-up"></i></div>'}</div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Recent stock movements</h3></div>
        <div class="list moves">${moves.length ? moves.map((mv) => `<div class="list-row"><div class="grow">${esc(mv.name)}<div class="muted small">${fmtDateTime(mv.ts)} · ${esc(mv.type)}${mv.ref ? ' ' + esc(mv.ref) : ''}${mv.reason ? ' · ' + esc(mv.reason) : ''} · ${esc(mv.userName || '')}</div></div><b class="${mv.qty > 0 ? 'green' : 'red'}">${mv.qty > 0 ? '+' : ''}${qtyStr(mv.qty)}</b></div>`).join('') : '<div class="muted">No movements yet.</div>'}</div>
      </div>
    </div>`;
  $('#s-recv', el).onclick = () => receiveStock();
  $('#s-adj', el).onclick = adjustStock;
  $('#s-take', el).onclick = stockTake;
  const o = $('#s-order', el);
  if (o) o.onclick = () => {
    const text = `Order from ${S.settings.bizName}:\n` + low.map((p) => `- ${p.name}`).join('\n');
    window.open(whatsappLink('', text), '_blank');
  };
}

function productOptions() {
  return S.products.filter((p) => p.trackStock).map((p) => `<option value="${p.id}">${p.code ? esc(p.code) + " · " : ""}${esc(p.name)} (${qtyStr(p.stock)})</option>`).join('');
}

export function receiveStock(done) {
  const lines = [];
  const m = modal(`<div class="modal-head"><h3>Receive stock</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body form">
      <label>Supplier<input class="input" id="r-sup" placeholder="e.g. Bakers Inn, OK Wholesale"></label>
      <div class="row">
        <label class="grow">Product<select class="input" id="r-p"><option value="">Choose…</option>${productOptions()}</select></label>
      </div>
      <div class="row">
        <label class="grow">Quantity<input class="input" id="r-q" type="number" step="any" min="0"></label>
        <label class="grow">Cost per unit<input class="input" id="r-c" type="number" step="0.01" min="0"></label>
        <label class="grow">New sell price<input class="input" id="r-s" type="number" step="0.01" min="0"></label>
      </div>
      <button class="btn" id="r-add">+ Add line</button>
      <div class="list" id="r-lines"></div>
    </div>
    <div class="modal-foot"><span id="r-total" class="muted"></span><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save delivery</button></div>`, { wide: true });
  const sel = $('#r-p', m.el);
  sel.onchange = () => {
    const p = productById(sel.value);
    if (p) { $('#r-c', m.el).value = ((p.cost || 0) / 100).toFixed(2); $('#r-s', m.el).value = (p.price / 100).toFixed(2); $('#r-q', m.el).focus(); }
  };
  const draw = () => {
    $('#r-lines', m.el).innerHTML = lines.map((l, i) => `<div class="list-row"><span class="grow">${esc(l.p.name)} × ${qtyStr(l.qty)} @ ${money(l.cost)}</span><b>${money(Math.round(l.qty * l.cost))}</b><button class="btn ghost small" data-rm="${i}"><i data-i="x"></i></button></div>`).join('');
    $('#r-total', m.el).textContent = lines.length ? `Total: ${money(lines.reduce((a, l) => a + Math.round(l.qty * l.cost), 0))}` : '';
    $$('[data-rm]', m.el).forEach((b) => b.onclick = () => { lines.splice(Number(b.dataset.rm), 1); draw(); });
  };
  $('#r-add', m.el).onclick = () => {
    const p = productById(sel.value);
    const qty = parseFloat($('#r-q', m.el).value);
    if (!p || !(qty > 0)) return toast('Choose a product and quantity', 'err');
    lines.push({ p, qty, cost: toCents($('#r-c', m.el).value), price: $('#r-s', m.el).value ? toCents($('#r-s', m.el).value) : p.price });
    sel.value = ''; $('#r-q', m.el).value = ''; $('#r-c', m.el).value = ''; $('#r-s', m.el).value = '';
    draw();
  };
  $('[data-ok]', m.el).onclick = async () => {
    if (!lines.length && sel.value) $('#r-add', m.el).click();
    if (!lines.length) return toast('Add at least one line', 'err');
    const sup = $('#r-sup', m.el).value.trim();
    const ts = Date.now();
    await db.tx(['products', 'stockMoves'], (w) => {
      for (const l of lines) {
        l.p.stock = Math.round((l.p.stock + l.qty) * 1000) / 1000;
        if (l.cost) l.p.cost = l.cost;
        l.p.price = l.price;
        w.put('products', l.p);
        w.put('stockMoves', { id: uid('m'), ts, productId: l.p.id, name: l.p.name, qty: l.qty, type: 'received', reason: sup, cost: l.cost, userName: S.user.name, after: l.p.stock });
      }
    });
    m.close();
    toast('Stock received');
    if (done) done(); else renderStock(root);
  };
}

function adjustStock() {
  const m = modal(`<div class="modal-head"><h3>Adjust stock</h3></div>
    <form class="modal-body form">
      <label>Product<select class="input" name="p" required><option value="">Choose…</option>${productOptions()}</select></label>
      <div class="seg"><button type="button" class="on" data-dir="-1">Remove (−)</button><button type="button" data-dir="1">Add (+)</button></div>
      <label>Quantity<input class="input big" name="qty" type="number" step="any" min="0" required></label>
      <label>Reason<select class="input" name="reason">${['Damaged', 'Expired', 'Theft / missing', 'Own use', 'Returned to supplier', 'Count correction', 'Found extra', 'Other'].map((r) => `<option>${r}</option>`).join('')}</select></label>
    </form>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`);
  let dir = -1;
  $$('[data-dir]', m.el).forEach((b) => b.onclick = () => { dir = Number(b.dataset.dir); $$('[data-dir]', m.el).forEach((x) => x.classList.toggle('on', x === b)); });
  const f = $('form', m.el);
  const go = async (e) => {
    e && e.preventDefault();
    const p = productById(f.p.value);
    const qty = parseFloat(f.qty.value) * dir;
    if (!p || !qty) return toast('Choose product and quantity', 'err');
    p.stock = Math.round((p.stock + qty) * 1000) / 1000;
    await db.tx(['products', 'stockMoves'], (w) => {
      w.put('products', p, { local: true });
      w.put('stockMoves', { id: uid('m'), ts: Date.now(), productId: p.id, name: p.name, qty, type: 'adjust', reason: f.reason.value, cost: p.cost, userName: S.user.name, after: p.stock });
    });
    m.close();
    toast('Stock adjusted');
    renderStock(root);
  };
  f.onsubmit = go;
  $('[data-ok]', m.el).onclick = go;
}

function stockTake() {
  const list = S.products.filter((p) => p.trackStock);
  if (!list.length) return toast('No stock-tracked products yet', 'err');
  const m = modal(`<div class="modal-head"><h3>Stock take</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body">
      <p class="muted">Count what is on the shelves. Leave blank to skip an item. Differences are recorded.</p>
      <input class="input search" id="st-q" placeholder="Filter">
      <div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th class="r">System</th><th class="r">Counted</th></tr></thead>
      <tbody>${list.map((p) => `<tr data-name="${esc(p.name.toLowerCase())}"><td>${esc(p.name)}</td><td class="r">${qtyStr(p.stock)}</td><td class="r"><input class="input count" data-id="${p.id}" type="number" step="any" min="0" inputmode="decimal"></td></tr>`).join('')}</tbody></table></div>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Apply counts</button></div>`, { wide: true });
  $('#st-q', m.el).oninput = (e) => {
    const s = e.target.value.toLowerCase();
    $$('tr[data-name]', m.el).forEach((r) => { r.style.display = r.dataset.name.includes(s) ? '' : 'none'; });
  };
  $('[data-ok]', m.el).onclick = async () => {
    const changes = $$('.count', m.el).filter((i) => i.value !== '').map((i) => ({ p: productById(i.dataset.id), counted: parseFloat(i.value) }))
      .filter((c) => c.p && c.counted !== c.p.stock);
    if (!changes.length) { m.close(); return toast('No differences'); }
    const lossValue = changes.reduce((a, c) => a + (c.counted - c.p.stock) * (c.p.cost || 0), 0);
    if (!(await confirmBox(`${changes.length} item(s) differ. Value of difference: ${money(Math.round(lossValue))}. Apply?`))) return;
    const ts = Date.now();
    await db.tx(['products', 'stockMoves'], (w) => {
      for (const c of changes) {
        const diff = Math.round((c.counted - c.p.stock) * 1000) / 1000;
        c.p.stock = c.counted;
        w.put('products', c.p, { local: true });
        w.put('stockMoves', { id: uid('m'), ts, productId: c.p.id, name: c.p.name, qty: diff, type: 'stock take', cost: c.p.cost, userName: S.user.name, after: c.counted });
      }
    });
    await db.kvSet('lastStockTake', ts);
    m.close();
    toast('Stock take applied');
    renderStock(root);
  };
}

export { UNITS, promptBox };
