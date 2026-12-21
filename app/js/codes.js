// Product codes: suggest the next code, draw Code 128 barcodes, and print price/barcode labels.
import { S, money, categories } from './state.js';
import { $, $$, esc, toast, modal } from './util.js';
import { printHTML } from './receipt.js';

export const CODE_OK = /^[A-Za-z0-9\-_.\/ ]{1,32}$/;

// ---- next code ----
function prefixFor(category) {
  const letters = String(category || '').toUpperCase().replace(/[^A-Z]/g, '');
  return (letters.slice(0, 3) || 'PRD').padEnd(3, 'X');
}
export function nextCode(category, taken = null) {
  const mode = S.settings.codePrefix || 'auto';
  if (mode === 'off') return '';
  const used = taken || new Set(S.products.flatMap((p) => [p.code, p.barcode]).filter(Boolean).map((c) => c.toUpperCase()));
  if (mode === 'num') {
    let n = 1000;
    for (const c of used) if (/^\d{4,6}$/.test(c)) n = Math.max(n, Number(c));
    do n++; while (used.has(String(n)));
    return String(n);
  }
  const pre = prefixFor(category);
  let n = 0;
  const re = new RegExp(`^${pre}-(\\d+)$`);
  for (const c of used) { const m = c.match(re); if (m) n = Math.max(n, Number(m[1])); }
  let code;
  do code = `${pre}-${String(++n).padStart(3, '0')}`; while (used.has(code));
  return code;
}
// Another product already uses this as its code or barcode?
export function codeClash(code, self) {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return null;
  return S.products.find((p) => p !== self && ((p.code || '').toLowerCase() === c || (p.barcode || '').toLowerCase() === c)) || null;
}

// ---- Code 128 ----
const P = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
// Returns the bar/space widths (in modules), starting with a bar. Digits-only codes of even length use the compact set C.
export function code128(text) {
  const s = String(text);
  let vals;
  if (/^\d+$/.test(s) && s.length >= 4 && s.length % 2 === 0) {
    vals = [105];
    for (let i = 0; i < s.length; i += 2) vals.push(Number(s.slice(i, i + 2)));
  } else {
    vals = [104];
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      if (c < 32 || c > 126) throw new Error('Barcodes can only use plain letters, numbers and - _ . /');
      vals.push(c - 32);
    }
  }
  let sum = vals[0];
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, 106);
  return vals.map((v) => P[v]).join('');
}
export function barcodeSVG(text, { height = 40, showText = true } = {}) {
  const widths = code128(text).split('').map(Number);
  const quiet = 10;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  let x = quiet, rects = '';
  widths.forEach((w, i) => { if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${w}" height="${height}"/>`; x += w; });
  const th = showText ? 11 : 0;
  return `<svg class="bc" viewBox="0 0 ${total} ${height + th}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
    <g fill="#000">${rects}</g>${showText ? `<text x="${total / 2}" y="${height + 10}" text-anchor="middle" font-family="monospace" font-size="10">${esc(text)}</text>` : ''}</svg>`;
}

// ---- labels ----
const LAYOUTS = {
  a4: { label: 'A4 sheet — 3 × 8 labels (70 × 37 mm)', page: '@page { size: A4; margin: 8mm 4mm; }', cls: 'lbl-a4' },
  roll40: { label: 'Label printer — 40 × 30 mm', page: '@page { size: 40mm 30mm; margin: 0; }', cls: 'lbl-40' },
  roll58: { label: 'Receipt printer — 58 mm roll', page: '@page { size: 58mm auto; margin: 0; }', cls: 'lbl-58' },
};
export function labelHTML(p, opts) {
  const value = p.barcode || p.code;
  return `<div class="lbl">
    ${opts.shop ? `<div class="lbl-shop">${esc(S.settings.bizName)}</div>` : ''}
    <div class="lbl-name">${esc(p.name)}</div>
    ${opts.price ? `<div class="lbl-price">${money(p.price)}${p.unit && p.unit !== 'each' ? `<small>/${esc(p.unit)}</small>` : ''}</div>` : ''}
    ${value ? barcodeSVG(value) : ''}
  </div>`;
}

let labelOpts = { layout: 'a4', shop: true, price: true };
export function printLabels(preselect = null, { onCodes } = {}) {
  const sel = new Map(); // productId -> copies
  (preselect || []).forEach((p) => sel.set(p.id, 1));
  let cat = 'All', q = '';
  const m = modal(`<div class="modal-head"><h3><i data-i="tag"></i>Print barcode labels</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
    <div class="modal-body">
      <div class="labels-ui">
        <div>
          <div class="toolbar"><input class="input search" id="lb-q" placeholder="Search"><select class="input" id="lb-cat"><option>All</option>${categories().map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
          <div class="btn-row"><button class="btn small" id="lb-all">Select all shown</button><button class="btn small" id="lb-stock">Copies = stock on hand</button><button class="btn small ghost" id="lb-none">Clear</button></div>
          <div class="lb-list" id="lb-list"></div>
        </div>
        <div class="lb-side">
          <label class="form">Layout<select class="input" id="lb-layout">${Object.entries(LAYOUTS).map(([k, v]) => `<option value="${k}" ${k === labelOpts.layout ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="lb-shop" ${labelOpts.shop ? 'checked' : ''}> Shop name</label>
          <label class="check"><input type="checkbox" id="lb-price" ${labelOpts.price ? 'checked' : ''}> Price</label>
          <div class="lb-preview" id="lb-prev"></div>
        </div>
      </div>
    </div>
    <div class="modal-foot"><span class="muted small" id="lb-count"></span><span class="spacer"></span><button class="btn" data-close>Close</button><button class="btn primary" id="lb-print"><i data-i="printer"></i>Print labels</button></div>`, { wide: true });
  const shown = () => S.products.filter((p) => p.active !== false && (cat === 'All' || (p.category || 'General') === cat) && (!q || `${p.name} ${p.code || ''} ${p.barcode || ''}`.toLowerCase().includes(q)));
  const count = () => [...sel.values()].reduce((a, b) => a + b, 0);
  function preview() {
    const first = S.products.find((p) => sel.has(p.id)) || S.products.find((p) => p.code || p.barcode);
    $('#lb-prev', m.el).innerHTML = first ? `<div class="${LAYOUTS[labelOpts.layout].cls} lbl-screen">${labelHTML(first, labelOpts)}</div>` : '';
    $('#lb-count', m.el).textContent = `${count()} label(s)`;
  }
  function draw() {
    const list = shown();
    $('#lb-list', m.el).innerHTML = list.length ? list.map((p) => {
      const has = p.code || p.barcode;
      return `<div class="lb-row ${sel.has(p.id) ? 'on' : ''}">
        <label class="check grow"><input type="checkbox" data-p="${p.id}" ${sel.has(p.id) ? 'checked' : ''} ${has ? '' : 'disabled'}>
          <span><b>${esc(p.name)}</b><span class="muted small"> ${has ? esc(p.barcode || p.code) : '— no code yet'}</span></span></label>
        <input class="input lb-n" type="number" min="1" step="1" data-n="${p.id}" value="${sel.get(p.id) || 1}" ${sel.has(p.id) ? '' : 'disabled'}>
      </div>`;
    }).join('') : '<div class="empty small">No products</div>';
    const missing = list.filter((p) => !p.code && !p.barcode).length;
    if (missing && onCodes) $('#lb-list', m.el).insertAdjacentHTML('afterbegin', `<div class="warn-box small">${missing} product(s) have no code. <button class="btn small" id="lb-gen">Give them codes</button></div>`);
    $$('[data-p]', m.el).forEach((c) => c.onchange = () => { if (c.checked) sel.set(c.dataset.p, 1); else sel.delete(c.dataset.p); draw(); });
    $$('[data-n]', m.el).forEach((i) => i.oninput = () => { sel.set(i.dataset.n, Math.max(1, Math.min(500, parseInt(i.value, 10) || 1))); preview(); });
    const g = $('#lb-gen', m.el);
    if (g) g.onclick = async () => { await onCodes(); draw(); };
    preview();
  }
  $('#lb-q', m.el).oninput = (e) => { q = e.target.value.toLowerCase(); draw(); };
  $('#lb-cat', m.el).onchange = (e) => { cat = e.target.value; draw(); };
  $('#lb-all', m.el).onclick = () => { shown().filter((p) => p.code || p.barcode).forEach((p) => sel.has(p.id) || sel.set(p.id, 1)); draw(); };
  $('#lb-stock', m.el).onclick = () => { shown().filter((p) => (p.code || p.barcode) && p.trackStock && p.stock > 0).forEach((p) => sel.set(p.id, Math.min(500, Math.ceil(p.stock)))); draw(); };
  $('#lb-none', m.el).onclick = () => { sel.clear(); draw(); };
  $('#lb-layout', m.el).onchange = (e) => { labelOpts.layout = e.target.value; preview(); };
  $('#lb-shop', m.el).onchange = (e) => { labelOpts.shop = e.target.checked; preview(); };
  $('#lb-price', m.el).onchange = (e) => { labelOpts.price = e.target.checked; preview(); };
  $('#lb-print', m.el).onclick = () => {
    if (!count()) return toast('Tick the products to print', 'err');
    const lay = LAYOUTS[labelOpts.layout];
    const items = [];
    for (const [id, n] of sel) { const p = S.products.find((x) => x.id === id); if (p) for (let i = 0; i < n; i++) items.push(labelHTML(p, labelOpts)); }
    printHTML(`<style>${lay.page}</style><div class="labels ${lay.cls}">${items.join('')}</div>`);
  };
  draw();
}
