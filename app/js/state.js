import * as db from './db.js';
import { DEFAULT_CURRENCIES } from './templates.js';
import { fmtNum } from './util.js';

export const DEFAULT_SETTINGS = {
  bizName: 'My Shop', bizType: 'tuckshop', phone: '', address: '', city: '', taxId: '', vatNo: '',
  receiptFooter: 'Thank you for shopping with us!', receiptHeader: '',
  currencies: DEFAULT_CURRENCIES, taxRate: 0, taxInclusive: true, printerWidth: 58, autoPrint: false,
  autoLockMin: 0, allowNegativeStock: true, cashierCanEditPrice: false, cashierCanDiscount: false,
  lowStockDefault: 5, requireCustomerForCredit: true, theme: 'calm', perms: null, codePrefix: 'auto', showCodes: true,
  email: '', logo: '', motto: '', logoOnReceipt: true, quoteValidDays: 7, quoteTerms: null, quoteBank: '',
};

export const THEMES = {
  calm: { label: 'Calm', brand: '#18181b', side: '#ffffff' },
  midnight: { label: 'Midnight Blue', brand: '#2f5bea', side: '#0f1b2d' },
  ocean: { label: 'Ocean Teal', brand: '#0e7490', side: '#0b2530' },
  emerald: { label: 'Emerald', brand: '#0f8a5f', side: '#0c241c' },
  sunset: { label: 'Sunset', brand: '#c2491f', side: '#2a1611' },
  royal: { label: 'Royal Purple', brand: '#6d3fd6', side: '#1c1433' },
};
export function applyTheme(name = S.settings.theme) {
  const t = THEMES[name] ? name : 'calm';
  document.documentElement.dataset.theme = t;
  const m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = THEMES[t].side;
}

export const S = {
  settings: { ...DEFAULT_SETTINGS },
  products: [], customers: [], users: [], held: [],
  user: null,
  view: 'sell',
  cart: newCart(),
  sell: { cat: 'All', q: '', showCart: false, hi: -1, sel: null, mode: (() => { try { return localStorage.getItem('tengesa-sellmode') || 'items'; } catch { return 'items'; } })() },
};

export function newCart() { return { lines: [], customerId: null, discount: 0, note: '', approvals: [] }; }

export async function loadAll() {
  S.settings = { ...DEFAULT_SETTINGS, ...(await db.kvGet('settings', {})) };
  [S.products, S.customers, S.users, S.held] = await Promise.all([db.all('products'), db.all('customers'), db.all('users'), db.all('held')]);
  S.products.sort((a, b) => a.name.localeCompare(b.name));
  S.customers.sort((a, b) => a.name.localeCompare(b.name));
  if (!S.settings.lookV2) { if (S.settings.theme === 'midnight') S.settings.theme = 'calm'; S.settings.lookV2 = true; await db.kvSet('settings', S.settings); }
  applyTheme();
}
export async function saveSettings(patch) {
  Object.assign(S.settings, patch);
  await db.kvSet('settings', S.settings);
  if ('theme' in patch) applyTheme();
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
// The owner can do everything. What managers and cashiers may do is chosen by the owner
// (Settings → Staff & PINs). A cashier can still do a blocked action if a manager approves it with their PIN.
export const ROLES = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier' };
export const PERM_GROUPS = [
  { title: 'At the till', items: [
    ['discount', 'Give discounts'],
    ['editPrice', 'Change prices at the till'],
    ['voidItems', 'Remove items or cancel a sale'],
    ['credit', 'Sell on credit (on account)'],
    ['refund', 'Refund sales'],
    ['salesAll', 'See everyone\'s sales, not just their own'],
    ['cashup', 'Do the cash-up'],
  ] },
  { title: 'Back office', items: [
    ['reports', 'Dashboard, reports and profit'],
    ['products', 'Add and edit products, prices and codes'],
    ['stock', 'Receive and adjust stock'],
    ['expenses', 'Record expenses'],
    ['customers', 'Customers and debt payments'],
  ] },
];
export const PERM_LABEL = Object.fromEntries(PERM_GROUPS.flatMap((g) => g.items));
// Actions a manager can approve for a cashier at the till.
export const APPROVABLE = ['discount', 'editPrice', 'voidItems', 'credit', 'refund'];
const ALL_PERMS = PERM_GROUPS.flatMap((g) => g.items.map(([k]) => k));
export const DEFAULT_PERMS = {
  manager: [...ALL_PERMS],
  cashier: ['voidItems', 'credit', 'customers', 'cashup'],
};
export function rolePerms(role) {
  const saved = S.settings.perms && S.settings.perms[role];
  if (saved) return saved;
  const d = [...(DEFAULT_PERMS[role] || [])];
  // carry over the two older on/off settings
  if (role === 'cashier' && S.settings.cashierCanDiscount) d.push('discount');
  if (role === 'cashier' && S.settings.cashierCanEditPrice) d.push('editPrice');
  return d;
}
export function roleCan(role, p) {
  if (role === 'owner') return true;
  if (p === 'sell') return true;
  if (p === 'settings') return false;
  return rolePerms(role).includes(p);
}
export function can(p) {
  return !!S.user && roleCan(S.user.role, p);
}
export const isBackOffice = (u = S.user) => !!u && (u.role === 'owner' || roleCan(u.role, 'reports'));

// ---- cart maths ----
export function lineTotal(l) { return Math.round(l.qty * l.price) - (l.disc || 0); }
export const VAT_CLASSES = { std: 'Standard', zero: 'Zero-rated', exempt: 'Exempt' };
export function cartTotals(cart = S.cart) {
  const subtotal = cart.lines.reduce((a, l) => a + lineTotal(l), 0);
  const discount = Math.min(cart.discount || 0, subtotal);
  const after = subtotal - discount;
  const r = (Number(S.settings.taxRate) || 0) / 100;
  // VAT is worked out per type: standard-rated, zero-rated or exempt. A discount on the whole
  // sale is shared across the types in proportion; any rounding cent goes to the last type.
  const byCls = {};
  for (const l of cart.lines) { const c = r > 0 ? VAT_CLASSES[l.vat] ? l.vat : 'std' : 'none'; byCls[c] = (byCls[c] || 0) + lineTotal(l); }
  const keys = Object.keys(byCls).filter((k) => byCls[k]);
  const vat = {};
  let left = after, tax = 0, total = after;
  keys.forEach((k, i) => {
    const gross = i === keys.length - 1 ? left : Math.round(byCls[k] * (subtotal ? after / subtotal : 0));
    left -= gross;
    let t = 0, net = gross;
    if (k === 'std' && r > 0) {
      if (S.settings.taxInclusive) { t = gross - Math.round(gross / (1 + r)); net = gross - t; } else { t = Math.round(gross * r); total += t; }
    }
    tax += t;
    vat[k] = { net, tax: t };
  });
  const items = cart.lines.reduce((a, l) => a + l.qty, 0);
  return { subtotal, discount, tax, total, items, vat };
}

export function productById(id) { return S.products.find((p) => p.id === id); }
export function customerById(id) { return S.customers.find((c) => c.id === id); }
export function isLow(p) { return p.trackStock && p.stock <= (p.lowStock ?? S.settings.lowStockDefault); }

// A fixed, calm palette for the thin category strip on product cards. No red (red means "problem").
const CAT_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#84cc16', '#f97316', '#64748b'];
export function catColor(name) {
  const i = categories().indexOf(name);
  return CAT_COLORS[(i < 0 ? 0 : i) % CAT_COLORS.length];
}
export function categories() {
  return [...new Set(S.products.filter((p) => p.active !== false).map((p) => p.category || 'General'))].sort();
}

// ---- the shop's own brand: logo (optional) and motto ----
export function bizInitials(name = S.settings.bizName) {
  return String(name || 'S').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'S';
}
const okLogo = (s) => (typeof s === 'string' && s.length < 120000 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '');
export const shopLogo = () => okLogo(S.settings.logo);
// The mark shown in the menu, top bar and login screens: their logo, or their initials.
export function brandMark(cls = 'logo') {
  const l = shopLogo();
  return l ? `<span class="${cls} has-img"><img src="${l}" alt=""></span>` : `<span class="${cls}">${bizInitials().replace(/[<>&"]/g, '')}</span>`;
}
