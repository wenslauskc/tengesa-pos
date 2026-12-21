import * as db from './db.js';
import { DEFAULT_CURRENCIES } from './templates.js';
import { fmtNum } from './util.js';

export const DEFAULT_SETTINGS = {
  bizName: 'My Shop', bizType: 'tuckshop', phone: '', address: '', city: '', taxId: '', vatNo: '',
  receiptFooter: 'Thank you for shopping with us!', receiptHeader: '',
  currencies: DEFAULT_CURRENCIES, taxRate: 0, taxInclusive: true, printerWidth: 58, autoPrint: false,
  autoLockMin: 0, allowNegativeStock: true, cashierCanEditPrice: false, cashierCanDiscount: false,
  lowStockDefault: 5, requireCustomerForCredit: true,
};

export const S = {
  settings: { ...DEFAULT_SETTINGS },
  products: [], customers: [], users: [], held: [],
  user: null,
  view: 'sell',
  cart: newCart(),
  sell: { cat: 'All', q: '', showCart: false },
};

export function newCart() { return { lines: [], customerId: null, discount: 0, note: '' }; }

export async function loadAll() {
  S.settings = { ...DEFAULT_SETTINGS, ...(await db.kvGet('settings', {})) };
  [S.products, S.customers, S.users, S.held] = await Promise.all([db.all('products'), db.all('customers'), db.all('users'), db.all('held')]);
  S.products.sort((a, b) => a.name.localeCompare(b.name));
  S.customers.sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveSettings(patch) {
  Object.assign(S.settings, patch);
  await db.kvSet('settings', S.settings);
}

// ---- currencies (first currency is the base; all money stored in base cents) ----
export const baseCur = () => S.settings.currencies[0];
export const curs = () => S.settings.currencies.filter((c, i) => i === 0 || c.on);
export const cur = (code) => S.settings.currencies.find((c) => c.code === code) || baseCur();
export const convert = (baseCents, code) => Math.round(baseCents * cur(code).rate);
export const toBase = (curCents, code) => Math.round(curCents / cur(code).rate);
export function money(baseCents, code) {
  const c = code ? cur(code) : baseCur();
  const v = code ? convert(baseCents, code) : baseCents;
  return `${v < 0 ? '-' : ''}${c.symbol}${fmtNum(Math.abs(v))}`;
}
// amount already in the currency's own cents
export function moneyIn(curCents, code) {
  const c = cur(code);
  return `${curCents < 0 ? '-' : ''}${c.symbol}${fmtNum(Math.abs(curCents))}`;
}
export function moneyAll(baseCents) {
  return curs().map((c) => money(baseCents, c.code)).join(' · ');
}

// ---- roles & permissions ----
export const ROLES = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier' };
const PERMS = {
  cashier: ['sell', 'sales', 'customers', 'cashup'],
  manager: ['sell', 'sales', 'customers', 'cashup', 'products', 'stock', 'expenses', 'reports', 'refund', 'discount', 'editPrice', 'salesAll'],
};
export function can(p) {
  const u = S.user;
  if (!u) return false;
  if (u.role === 'owner') return true;
  if (p === 'editPrice' && S.settings.cashierCanEditPrice) return true;
  if (p === 'discount' && S.settings.cashierCanDiscount) return true;
  return (PERMS[u.role] || []).includes(p);
}

// ---- cart maths ----
export function lineTotal(l) { return Math.round(l.qty * l.price) - (l.disc || 0); }
export function cartTotals(cart = S.cart) {
  const subtotal = cart.lines.reduce((a, l) => a + lineTotal(l), 0);
  const discount = Math.min(cart.discount || 0, subtotal);
  const after = subtotal - discount;
  const r = (Number(S.settings.taxRate) || 0) / 100;
  let tax = 0, total = after;
  if (r > 0) {
    if (S.settings.taxInclusive) tax = after - Math.round(after / (1 + r));
    else { tax = Math.round(after * r); total = after + tax; }
  }
  const items = cart.lines.reduce((a, l) => a + l.qty, 0);
  return { subtotal, discount, tax, total, items };
}

export function productById(id) { return S.products.find((p) => p.id === id); }
export function customerById(id) { return S.customers.find((c) => c.id === id); }
export function isLow(p) { return p.trackStock && p.stock <= (p.lowStock ?? S.settings.lowStockDefault); }

export function catColor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 92%)`;
}
export function categories() {
  return [...new Set(S.products.filter((p) => p.active !== false).map((p) => p.category || 'General'))].sort();
}
