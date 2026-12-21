export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function uid(prefix = '') {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return prefix + Date.now().toString(36) + [...a].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8);
}
// Money is stored as integer cents in the base currency to avoid rounding errors.
export const toCents = (v) => Math.round((parseFloat(String(v).replace(/[^\d.-]/g, '')) || 0) * 100);
export const fromCents = (c) => (c / 100).toFixed(2);

export function fmtNum(c) {
  return (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const DAY = 86400000;
export function startOfDay(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function fmtDate(t) { return new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
export function fmtTime(t) { return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
export function fmtDateTime(t) { return `${fmtDate(t)} ${fmtTime(t)}`; }
export function isoDay(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Zimbabwe mobile numbers -> WhatsApp international format
export function waNumber(phone) {
  let p = String(phone || '').replace(/\D/g, '');
  if (!p) return '';
  if (p.startsWith('0')) p = '263' + p.slice(1);
  else if (p.length === 9 && p.startsWith('7')) p = '263' + p;
  return p;
}
export function whatsappLink(phone, text) {
  const n = waNumber(phone);
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let toastTimer;
export function toast(msg, type = 'ok') {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.className = `toast show ${type}`;
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), type === 'err' ? 4500 : 2500);
  if (type === 'err' && navigator.vibrate) navigator.vibrate(120);
}

// Modal dialog. Returns { el, close }. onClose runs when dismissed.
export function modal(html, { wide = false, onClose, dismissable = true } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog">${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => {
    if (e.key !== 'Escape' || !dismissable) return;
    const all = document.querySelectorAll('.modal-wrap');
    if (all[all.length - 1] === wrap) { e.stopImmediatePropagation(); close(); } // only the top window closes
  };
  document.addEventListener('keydown', onKey);
  if (dismissable) wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  const first = wrap.querySelector('[autofocus]');
  if (first) setTimeout(() => first.focus(), 30);
  return { el: wrap.firstElementChild, close };
}

export function confirmBox(message, { ok = 'Yes', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal(`<div class="modal-body"><p class="confirm-msg">${esc(message)}</p></div>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-ok autofocus>${esc(ok)}</button></div>`,
    { onClose: () => { if (!answered) resolve(false); } });
    m.el.querySelector('[data-ok]').onclick = () => { answered = true; m.close(); resolve(true); };
  });
}

export function promptBox(title, { value = '', placeholder = '', type = 'text', ok = 'OK' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal(`<div class="modal-head"><h3>${esc(title)}</h3></div>
      <form class="modal-body"><input class="input" name="v" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autofocus ${type === 'number' ? 'step="any" inputmode="decimal"' : ''}></form>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${esc(ok)}</button></div>`,
    { onClose: () => { if (!answered) resolve(null); } });
    const done = (e) => { e && e.preventDefault(); answered = true; const v = m.el.querySelector('input').value; m.close(); resolve(v); };
    m.el.querySelector('form').onsubmit = done;
    m.el.querySelector('[data-ok]').onclick = done;
  });
}

export function download(filename, content, type = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function toCSV(rows) {
  return rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
}
export function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}
