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
  // move to the first field, unless the person has already clicked or tabbed into the window
  if (first) setTimeout(() => { if (!wrap.contains(document.activeElement) || document.activeElement === wrap) first.focus(); }, 30);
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

// ---------- product photos ----------
// Photos are shrunk on the device to a small square (about 10-25 KB) so they work offline,
// sync quickly between tills and fit in backups.
export const safeImg = (s) => (typeof s === 'string' && s.length < 60000 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '');
export async function shrinkImage(file, size = 240, maxChars = 32000) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Choose a photo (JPG or PNG)');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not open that photo')); i.src = url; });
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    const s = Math.min(img.naturalWidth, img.naturalHeight); // centre square crop
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    const webp = c.toDataURL('image/webp', 0.8).startsWith('data:image/webp');
    const type = webp ? 'image/webp' : 'image/jpeg';
    let out = '';
    for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) { out = c.toDataURL(type, q); if (out.length <= maxChars) break; }
    if (out.length > maxChars) { c.width = c.height = 160; c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 160, 160); out = c.toDataURL(type, 0.6); }
    return out;
  } finally { URL.revokeObjectURL(url); }
}

// Shop logo: keep its shape and any see-through background, fit inside 480 x 200.
export async function shrinkLogo(file, maxChars = 110000) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Choose a picture (PNG or JPG)');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not open that picture')); i.src = url; });
    let out = '';
    for (const [W, H] of [[480, 200], [360, 150], [240, 100]]) {
      const k = Math.min(1, W / img.naturalWidth, H / img.naturalHeight);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const webp = c.toDataURL('image/webp', 0.9);
      out = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/png');
      if (out.length <= maxChars) return out;
    }
    throw new Error('That picture is too detailed. Try a simpler or smaller logo.');
  } finally { URL.revokeObjectURL(url); }
}
