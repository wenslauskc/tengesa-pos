// Direct printing to thermal receipt printers (ESC/POS), without the browser's print window.
//   USB        WebUSB: Chrome/Edge on Windows, Mac, Linux, ChromeOS and Android (OTG cable)
//   Bluetooth  Web Bluetooth (BLE printers): Chrome/Edge on Android, Windows, Mac, ChromeOS
//   Serial     Web Serial: USB-serial printers, or Bluetooth printers paired as a COM port
// The printer is chosen once per till and remembered. If anything fails, the normal browser
// print is used instead, so a receipt is never lost.
import { S, money, moneyIn, lineTotal, shopLogo } from './state.js';
import { verifyCode, isVatShop } from './fiscal.js';

const KEY = 'tengesa-printer';
export function printerConfig() {
  try { return { type: 'browser', drawer: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { type: 'browser', drawer: false }; }
}
function saveConfig(c) { localStorage.setItem(KEY, JSON.stringify(c)); }
export function setPrinterOption(patch) { saveConfig({ ...printerConfig(), ...patch }); }

export const support = () => ({
  secure: window.isSecureContext,
  usb: !!navigator.usb, bluetooth: !!navigator.bluetooth, serial: !!navigator.serial,
});

// ------------------------------------------------------------------ ESC/POS encoder
const ESC = 0x1b, GS = 0x1d;
// Printers use code page 437 by default. Characters outside it are swapped for close ASCII.
const SWAP = { '–': '-', '—': '-', '−': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '·': '-', '×': 'x', '€': 'EUR', '£': 'GBP', '▥': '#', ' ': ' ' };
function ascii(s) {
  return String(s ?? '').replace(/[^\x20-\x7e\n]/g, (c) => SWAP[c] ?? (c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '') || '?'));
}
export class Escpos {
  constructor(cols = 32) { this.cols = cols; this.w = 1; this.buf = []; this.raw([ESC, 0x40]); }
  get room() { return Math.floor(this.cols / this.w); }
  raw(a) { for (const b of a) this.buf.push(b & 0xff); return this; }
  text(s) { for (const ch of ascii(s)) this.buf.push(ch.charCodeAt(0)); return this; }
  line(s = '') { return this.text(s).raw([0x0a]); }
  align(a) { return this.raw([ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0]); }
  bold(on) { return this.raw([ESC, 0x45, on ? 1 : 0]); }
  size(w = 1, h = 1) { this.w = w; return this.raw([GS, 0x21, ((w - 1) << 4) | (h - 1)]); }
  rule(ch = '-') { return this.line(ch.repeat(this.room)); }
  // "left ............ right" on one line; long left text wraps above
  pair(l, r, cols = this.room) {
    l = ascii(l); r = ascii(r);
    const room = cols - r.length - 1;
    const parts = wrap(l, Math.max(8, room));
    parts.slice(0, -1).forEach((p) => this.line(p));
    const last = parts[parts.length - 1] || '';
    return this.line(last + ' '.repeat(Math.max(1, cols - last.length - r.length)) + r);
  }
  wrapped(s) { wrap(ascii(s), this.room).forEach((p) => this.line(p)); return this; }
  feed(n = 3) { return this.raw([ESC, 0x64, n]); }
  cut() { return this.raw([GS, 0x56, 0x42, 0x00]); }
  drawer() { return this.raw([ESC, 0x70, 0x00, 0x19, 0xfa]); }
  qr(data, size = 6) {
    const d = [...new TextEncoder().encode(data)], n = d.length + 3;
    return this.raw([GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00]) // model 2
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, size]) // module size
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31]) // error level M
      .raw([GS, 0x28, 0x6b, n & 0xff, n >> 8, 0x31, 0x50, 0x30, ...d])
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30]);
  }
  // 1-bit raster image (GS v 0): bits = Uint8Array rows of width/8 bytes
  image(bits, width, height) {
    const wb = width / 8;
    return this.raw([GS, 0x76, 0x30, 0, wb & 0xff, wb >> 8, height & 0xff, height >> 8]).raw(bits);
  }
  bytes() { return new Uint8Array(this.buf); }
}
function wrap(s, w) {
  const indent = s.match(/^ */)[0];
  const out = []; let cur = '';
  s = s.slice(indent.length);
  for (const word of s.split(/ +/)) {
    if (!cur) cur = word;
    else if ((cur + ' ' + word).length <= w) cur += ' ' + word;
    else { out.push(cur); cur = word; }
    while (cur.length > w) { out.push(cur.slice(0, w)); cur = cur.slice(w); }
  }
  out.push(cur);
  return out.map((l) => indent + l);
}

// Logo to black-and-white dots (Floyd–Steinberg dithering), at most 70% of the paper width.
let logoCache = { src: '', w: 0, out: null };
async function logoBits(src, paperDots) {
  if (logoCache.src === src && logoCache.w === paperDots) return logoCache.out;
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const maxW = Math.floor((paperDots * 0.7) / 8) * 8, maxH = 120;
  const k = Math.min(maxW / img.width, maxH / img.height, 1);
  const w = Math.max(8, Math.round((img.width * k) / 8) * 8), h = Math.max(1, Math.round(img.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  const px = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const bits = new Uint8Array((w / 8) * h);
  for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
    const i = y * w + xx, old = g[i], v = old < 128 ? 0 : 255, e = old - v;
    if (!v) bits[y * (w / 8) + (xx >> 3)] |= 0x80 >> (xx & 7);
    if (xx + 1 < w) g[i + 1] += (e * 7) / 16;
    if (y + 1 < h) { if (xx) g[i + w - 1] += (e * 3) / 16; g[i + w] += (e * 5) / 16; if (xx + 1 < w) g[i + w + 1] += e / 16; }
  }
  logoCache = { src, w: paperDots, out: { bits, w, h } };
  return logoCache.out;
}

// ------------------------------------------------------------------ receipt layout
const qtyStr = (q) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, ''));
const methodName = (id) => ({ cash: 'Cash', ecocash: 'EcoCash', swipe: 'Swipe/Card', innbucks: 'InnBucks', onemoney: 'OneMoney', bank: 'Bank transfer', account: 'On account', storecredit: 'Store credit' }[id] || id);
const when = (t) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export async function receiptBytes(sale, { credit = false, drawer = false } = {}) {
  const st = S.settings, cols = Number(st.printerWidth) === 80 ? 48 : 32, dots = cols === 48 ? 576 : 384;
  const p = new Escpos(cols), cn = credit && sale.creditNote;
  p.align('center');
  if (st.logoOnReceipt !== false && shopLogo()) { try { const l = await logoBits(shopLogo(), dots); p.image(l.bits, l.w, l.h).line(); } catch { /* no logo */ } }
  p.bold(true).size(2, 2).wrapped(st.bizName).size(1, 1).bold(false);
  for (const v of [st.motto, st.receiptHeader, [st.address, st.city].filter(Boolean).join(', '), st.phone && 'Tel: ' + st.phone, st.taxId && 'BP/TIN: ' + st.taxId, st.vatNo && 'VAT No: ' + st.vatNo]) if (v) p.wrapped(v);
  p.align('left').rule();
  const title = cn ? 'CREDIT NOTE' : isVatShop() ? 'TAX INVOICE' : '';
  if (title) p.align('center').bold(true).line(title).bold(false).align('left');
  if (cn) { p.line('Credit note: ' + cn.no).line('For receipt: ' + sale.no).line(when(cn.ts)); if (cn.reason) p.wrapped('Reason: ' + cn.reason); }
  else { p.line((isVatShop() ? 'Invoice: ' : 'Receipt: ') + sale.no + (sale.status === 'refunded' ? ' (REFUNDED)' : '')).line(when(sale.ts)); }
  p.line('Served by: ' + sale.userName);
  const b = sale.buyer;
  if (b) { p.wrapped('Buyer: ' + b.name); if (b.address) p.wrapped(b.address); if (b.taxId) p.line('Buyer TIN: ' + b.taxId); if (b.vatNo) p.line('Buyer VAT: ' + b.vatNo); }
  else if (sale.customerName) p.wrapped('Customer: ' + sale.customerName);
  p.rule();
  for (const l of sale.lines) {
    p.wrapped(l.name);
    p.pair(`  ${qtyStr(l.qty)} ${l.unit && l.unit !== 'each' ? l.unit : 'x'} ${money(l.price)}${l.disc ? ` (-${money(l.disc)})` : ''}`, money(lineTotal(l)));
  }
  p.rule();
  if (sale.discount) p.pair('Subtotal', money(sale.subtotal)).pair('Discount', '-' + money(sale.discount));
  const v = sale.vat, rate = sale.vatRate ?? st.taxRate;
  if (v) {
    if (v.std) p.pair(`VAT ${rate}% on ${money(v.std.net)}`, money(v.std.tax));
    if (v.zero) p.pair('Zero-rated', money(v.zero.net));
    if (v.exempt) p.pair('Exempt', money(v.exempt.net));
  } else if (sale.tax) p.pair(`VAT ${rate}%`, money(sale.tax));
  p.bold(true).size(1, 2).pair(cn ? 'CREDIT' : 'TOTAL', (cn ? '-' : '') + money(sale.total)).size(1, 1).bold(false);
  if (!cn) {
    for (const c of st.currencies.filter((c, i) => i > 0 && c.on)) p.pair(`  ${c.code} @ ${c.rate}`, money(sale.total, c.code));
    p.rule();
    for (const pay of sale.payments) p.pair(methodName(pay.method) + (pay.currency !== st.currencies[0].code ? ' ' + pay.currency : ''), moneyIn(pay.amount, pay.currency));
    if (sale.change && sale.change.amount) p.pair('Change', moneyIn(sale.change.amount, sale.change.currency));
    if (sale.changeToCredit) p.pair('Change kept as credit', money(sale.changeToCredit));
  }
  const f = cn ? cn.fiscal : sale.fiscal;
  if (f) {
    p.rule().align('center').line(`Fiscal day ${f.dayNo} - No. ${f.counter} - ${f.globalNo}`).line('Device ' + f.deviceId).line('Verification ' + verifyCode(f));
    if (f.zimra && f.zimra.qr) p.qr(f.zimra.qr);
    p.align('left');
  }
  p.rule().align('center');
  if (st.receiptFooter) p.wrapped(st.receiptFooter);
  p.line('Powered by Tengesa POS').align('left').feed(4).cut();
  if (drawer) p.drawer();
  return p.bytes();
}

// ------------------------------------------------------------------ connections
let conn = null; // { type, write(bytes), name }
const BLE_SERVICES = [0x18f0, 0xff00, 0xffe0, 0xfee7, 0xae30, 0x49535343, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '0000ae30-0000-1000-8000-00805f9b34fb'];

async function openUsb(dev) {
  await dev.open();
  if (dev.configuration === null) await dev.selectConfiguration(1);
  for (const iface of dev.configuration.interfaces) {
    for (const alt of iface.alternates) {
      const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (out) {
        await dev.claimInterface(iface.interfaceNumber);
        if (alt.alternateSetting) await dev.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
        return { type: 'usb', name: dev.productName || 'USB printer', write: async (b) => { for (let i = 0; i < b.length; i += 4096) await dev.transferOut(out.endpointNumber, b.slice(i, i + 4096)); } };
      }
    }
  }
  throw new Error('This USB device is not a printer');
}
async function openSerial(port, baud) {
  if (!port.writable) await port.open({ baudRate: baud || 9600 });
  return { type: 'serial', name: 'Serial printer', write: async (b) => { const w = port.writable.getWriter(); try { await w.write(b); } finally { w.releaseLock(); } } };
}
async function openBle(dev) {
  const server = await dev.gatt.connect();
  for (const svc of await server.getPrimaryServices()) {
    for (const ch of await svc.getCharacteristics()) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) {
        const chunk = 180;
        return {
          type: 'bluetooth', name: dev.name || 'Bluetooth printer',
          write: async (b) => {
            if (!dev.gatt.connected) await dev.gatt.connect();
            for (let i = 0; i < b.length; i += chunk) {
              const part = b.slice(i, i + chunk);
              if (ch.properties.writeWithoutResponse) { await ch.writeValueWithoutResponse(part); await new Promise((r) => setTimeout(r, 15)); } else await ch.writeValueWithResponse(part);
            }
          },
        };
      }
    }
  }
  throw new Error('No printing channel found on this Bluetooth device');
}

// Ask the user to pick a printer (must be called from a tap/click).
export async function choosePrinter(type, { baud } = {}) {
  if (!window.isSecureContext) throw new Error('Direct printing needs https, or the till opened on this computer (localhost).');
  if (type === 'usb') {
    if (!navigator.usb) throw new Error('This browser cannot use USB printers. Use Chrome or Edge.');
    const dev = await navigator.usb.requestDevice({ filters: [] });
    conn = await openUsb(dev);
    saveConfig({ ...printerConfig(), type, name: conn.name, vendorId: dev.vendorId, productId: dev.productId });
  } else if (type === 'bluetooth') {
    if (!navigator.bluetooth) throw new Error('This browser cannot use Bluetooth printers. Use Chrome or Edge.');
    const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
    conn = await openBle(dev);
    saveConfig({ ...printerConfig(), type, name: conn.name, btId: dev.id });
  } else if (type === 'serial') {
    if (!navigator.serial) throw new Error('This browser cannot use serial printers. Use Chrome or Edge on a computer.');
    const port = await navigator.serial.requestPort();
    conn = await openSerial(port, baud);
    const info = port.getInfo ? port.getInfo() : {};
    saveConfig({ ...printerConfig(), type, name: conn.name, baud: baud || 9600, usbVendorId: info.usbVendorId, usbProductId: info.usbProductId });
  } else {
    conn = null;
    saveConfig({ ...printerConfig(), type: 'browser', name: '' });
  }
  return conn;
}

// Reconnect to the remembered printer without asking (USB and serial; Bluetooth when the browser allows).
async function reconnect() {
  const c = printerConfig();
  if (conn && conn.type === c.type) return conn;
  if (c.type === 'usb' && navigator.usb) {
    const dev = (await navigator.usb.getDevices()).find((d) => d.vendorId === c.vendorId && d.productId === c.productId);
    if (dev) conn = await openUsb(dev);
  } else if (c.type === 'serial' && navigator.serial) {
    const ports = await navigator.serial.getPorts();
    const port = ports.find((p) => { const i = p.getInfo ? p.getInfo() : {}; return i.usbVendorId === c.usbVendorId && i.usbProductId === c.usbProductId; }) || ports[0];
    if (port) conn = await openSerial(port, c.baud);
  } else if (c.type === 'bluetooth' && navigator.bluetooth && navigator.bluetooth.getDevices) {
    const dev = (await navigator.bluetooth.getDevices()).find((d) => d.id === c.btId);
    if (dev) conn = await openBle(dev);
  }
  return conn;
}

export const isDirect = () => printerConfig().type !== 'browser';
export const printerStatus = () => ({ ...printerConfig(), connected: !!conn });

export async function sendBytes(bytes) {
  const c = await reconnect();
  if (!c) throw new Error('Printer not connected. Settings → Receipt & Till → Printer.');
  try { await c.write(bytes); } catch (e) { conn = null; throw e; }
}

// Print a sale directly. Returns false when the browser's print window should be used instead.
export async function printDirect(sale, opts = {}) {
  if (!isDirect()) return false;
  const drawer = printerConfig().drawer && !opts.credit && sale.payments && sale.payments.some((p) => p.method === 'cash');
  await sendBytes(await receiptBytes(sale, { ...opts, drawer: drawer && opts.fresh }));
  return true;
}

export async function openDrawer() { await sendBytes(new Escpos().drawer().bytes()); }

export async function testPrint() {
  const st = S.settings, cols = Number(st.printerWidth) === 80 ? 48 : 32;
  const p = new Escpos(cols);
  p.align('center').bold(true).size(2, 2).line('Tengesa POS').size(1, 1).bold(false).line('Printer test').line(new Date().toLocaleString('en-GB')).align('left').rule();
  p.pair('Bread (loaf)', '$1.00').pair('Cooking oil 2L', '$4.50').rule().bold(true).pair('TOTAL', '$5.50').bold(false);
  p.line('1234567890'.repeat(5).slice(0, cols)).align('center').line('If this looks right,').line('you are ready to sell.').align('left').feed(4).cut();
  await sendBytes(p.bytes());
}
