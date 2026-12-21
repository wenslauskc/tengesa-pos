// Business types with starter categories and sample items (prices in USD; owners edit them).
// [name, category, price, cost, unit, stock] ; stock null = service (no stock tracking)
export const BUSINESS_TYPES = {
  tuckshop: {
    label: 'Tuckshop / General Dealer', icon: '<i data-i="store"></i>',
    items: [
      ['Bread (loaf)', 'Bakery', 1.0, 0.85, 'each', 30], ['Sugar 2kg', 'Groceries', 2.5, 2.1, 'each', 20],
      ['Cooking Oil 2L', 'Groceries', 4.5, 3.8, 'each', 15], ['Mealie Meal 10kg', 'Groceries', 7.0, 6.0, 'each', 10],
      ['Rice 2kg', 'Groceries', 2.8, 2.2, 'each', 15], ['Salt 1kg', 'Groceries', 0.6, 0.4, 'each', 20],
      ['Matches (box)', 'Household', 0.1, 0.06, 'each', 100], ['Candles (pack)', 'Household', 1.0, 0.7, 'each', 20],
      ['Coca-Cola 500ml', 'Drinks', 0.8, 0.55, 'each', 48], ['Mazoe Orange 2L', 'Drinks', 3.5, 2.9, 'each', 12],
      ['Airtime $1', 'Airtime', 1.0, 0.95, 'each', null], ['Washing Soap Bar', 'Household', 0.8, 0.55, 'each', 30],
    ],
  },
  grocery: {
    label: 'Grocery / Supermarket', icon: '<i data-i="shopping-cart"></i>',
    items: [
      ['Bread (loaf)', 'Bakery', 1.0, 0.85, 'each', 50], ['Milk 1L', 'Dairy', 1.2, 0.95, 'each', 40],
      ['Eggs (tray 30)', 'Dairy', 4.5, 3.6, 'each', 15], ['Sugar 2kg', 'Groceries', 2.5, 2.1, 'each', 30],
      ['Cooking Oil 2L', 'Groceries', 4.5, 3.8, 'each', 20], ['Mealie Meal 10kg', 'Groceries', 7.0, 6.0, 'each', 20],
      ['Tomatoes', 'Fresh', 1.5, 1.0, 'kg', 20], ['Potatoes 7.5kg', 'Fresh', 5.0, 3.8, 'each', 10],
      ['Chicken (whole)', 'Meat', 6.0, 4.8, 'each', 15], ['Toothpaste', 'Toiletries', 1.5, 1.1, 'each', 20],
    ],
  },
  hardware: {
    label: 'Hardware', icon: '<i data-i="hammer"></i>',
    items: [
      ['Cement 50kg', 'Building', 11.0, 9.5, 'bag', 40], ['Nails 3" (kg)', 'Fasteners', 2.5, 1.8, 'kg', 25],
      ['River Sand', 'Building', 45.0, 35.0, 'load', null], ['Brick (each)', 'Building', 0.12, 0.08, 'each', 2000],
      ['PVC Pipe 40mm', 'Plumbing', 6.0, 4.5, 'length', 20], ['Paint 5L White', 'Paint', 18.0, 14.0, 'each', 10],
      ['Roofing Sheet IBR 3m', 'Roofing', 14.0, 11.0, 'each', 30], ['Wheelbarrow', 'Tools', 45.0, 36.0, 'each', 4],
      ['Padlock', 'Security', 4.0, 2.8, 'each', 15], ['Electrical Wire 2.5mm (m)', 'Electrical', 0.5, 0.33, 'metre', 300],
    ],
  },
  pharmacy: {
    label: 'Pharmacy', icon: '<i data-i="pill"></i>',
    items: [
      ['Paracetamol 500mg x10', 'Pain Relief', 0.5, 0.25, 'pack', 100], ['ORS Sachet', 'General', 0.3, 0.15, 'each', 100],
      ['Cough Syrup 100ml', 'Cold & Flu', 4.0, 2.8, 'each', 20], ['Vitamin C x30', 'Vitamins', 3.5, 2.3, 'each', 25],
      ['Plasters (box)', 'First Aid', 1.5, 0.9, 'each', 30], ['Hand Sanitizer 500ml', 'Hygiene', 3.0, 2.0, 'each', 20],
      ['Consultation', 'Services', 5.0, 0, 'each', null], ['BP Check', 'Services', 1.0, 0, 'each', null],
    ],
  },
  salon: {
    label: 'Salon / Barber', icon: '<i data-i="scissors"></i>',
    items: [
      ['Haircut (men)', 'Services', 3.0, 0, 'each', null], ['Haircut (kids)', 'Services', 2.0, 0, 'each', null],
      ['Shave', 'Services', 2.0, 0, 'each', null], ['Braids', 'Services', 25.0, 0, 'each', null],
      ['Wash & Set', 'Services', 8.0, 0, 'each', null], ['Relaxer Treatment', 'Services', 10.0, 0, 'each', null],
      ['Hair Extensions (pack)', 'Products', 6.0, 4.0, 'each', 20], ['Hair Food', 'Products', 2.5, 1.6, 'each', 15],
    ],
  },
  restaurant: {
    label: 'Restaurant / Takeaway', icon: '<i data-i="utensils"></i>',
    items: [
      ['Sadza & Beef', 'Meals', 4.0, 1.8, 'plate', null], ['Sadza & Chicken', 'Meals', 4.0, 1.9, 'plate', null],
      ['Rice & Stew', 'Meals', 3.5, 1.5, 'plate', null], ['Chips (regular)', 'Fast Food', 2.0, 0.8, 'each', null],
      ['Burger', 'Fast Food', 3.5, 1.6, 'each', null], ['Boerewors Roll', 'Fast Food', 2.5, 1.2, 'each', null],
      ['Coca-Cola 500ml', 'Drinks', 1.0, 0.55, 'each', 48], ['Water 500ml', 'Drinks', 0.5, 0.25, 'each', 48],
    ],
  },
  clothing: {
    label: 'Clothing / Boutique', icon: '<i data-i="shirt"></i>',
    items: [
      ['T-Shirt', 'Tops', 8.0, 4.5, 'each', 30], ['Jeans', 'Bottoms', 20.0, 12.0, 'each', 20],
      ['Dress', 'Dresses', 25.0, 14.0, 'each', 15], ['School Uniform Set', 'Uniforms', 18.0, 11.0, 'each', 20],
      ['Sneakers', 'Shoes', 30.0, 18.0, 'pair', 12], ['Socks (3 pack)', 'Accessories', 3.0, 1.5, 'each', 30],
    ],
  },
  butchery: {
    label: 'Butchery', icon: '<i data-i="beef"></i>',
    items: [
      ['Beef (stewing)', 'Beef', 6.5, 5.0, 'kg', 50], ['Beef (steak)', 'Beef', 8.0, 6.0, 'kg', 30],
      ['Chicken pieces', 'Chicken', 4.5, 3.4, 'kg', 40], ['Pork chops', 'Pork', 6.0, 4.6, 'kg', 20],
      ['Boerewors', 'Sausage', 6.0, 4.4, 'kg', 25], ['Matumbu (tripe)', 'Offal', 3.0, 2.0, 'kg', 20],
    ],
  },
  bottlestore: {
    label: 'Bottle Store / Bar', icon: '<i data-i="beer"></i>',
    items: [
      ['Castle Lager 375ml', 'Beer', 1.5, 1.05, 'each', 96], ['Zambezi Lager', 'Beer', 1.5, 1.05, 'each', 96],
      ['Chibuku Super', 'Traditional', 1.0, 0.7, 'each', 50], ['Hunters Dry', 'Ciders', 2.0, 1.4, 'each', 48],
      ['Soft drink 500ml', 'Soft Drinks', 0.8, 0.55, 'each', 48], ['Ice (bag)', 'Other', 1.0, 0.4, 'each', 20],
    ],
  },
  agro: {
    label: 'Agro-dealer', icon: '<i data-i="sprout"></i>',
    items: [
      ['Maize Seed 10kg', 'Seed', 35.0, 28.0, 'bag', 20], ['Compound D 50kg', 'Fertilizer', 38.0, 31.0, 'bag', 30],
      ['Ammonium Nitrate 50kg', 'Fertilizer', 36.0, 29.0, 'bag', 30], ['Chick Feed 50kg', 'Stockfeed', 32.0, 26.0, 'bag', 15],
      ['Pesticide 1L', 'Chemicals', 9.0, 6.5, 'each', 20], ['Knapsack Sprayer', 'Equipment', 30.0, 22.0, 'each', 5],
    ],
  },
  electronics: {
    label: 'Phones & Electronics', icon: '<i data-i="monitor-smartphone"></i>',
    items: [
      ['Phone Charger', 'Accessories', 5.0, 2.5, 'each', 30], ['USB Cable', 'Accessories', 2.0, 0.8, 'each', 50],
      ['Earphones', 'Accessories', 4.0, 1.8, 'each', 25], ['Screen Protector', 'Accessories', 3.0, 0.6, 'each', 50],
      ['Phone Repair (screen)', 'Repairs', 25.0, 12.0, 'each', null], ['Solar Light Kit', 'Solar', 35.0, 24.0, 'each', 6],
    ],
  },
  services: {
    label: 'Services / Other', icon: '<i data-i="receipt"></i>',
    items: [
      ['Service fee', 'Services', 10.0, 0, 'each', null], ['Printing (page)', 'Printing', 0.1, 0.03, 'page', null],
      ['Photocopy (page)', 'Printing', 0.05, 0.02, 'page', null], ['Lamination', 'Printing', 1.0, 0.3, 'each', null],
    ],
  },
};

export const PAYMENT_METHODS = [
  { id: 'cash', label: 'Cash', icon: '<i data-i="banknote"></i>' },
  { id: 'ecocash', label: 'EcoCash', icon: '<i data-i="smartphone"></i>' },
  { id: 'swipe', label: 'Swipe / Card', icon: '<i data-i="credit-card"></i>' },
  { id: 'innbucks', label: 'InnBucks', icon: '<i data-i="monitor-smartphone"></i>' },
  { id: 'onemoney', label: 'OneMoney', icon: '<i data-i="smartphone"></i>' },
  { id: 'bank', label: 'Bank transfer', icon: '<i data-i="landmark"></i>' },
  { id: 'account', label: 'On account (credit)', icon: '<i data-i="notebook-pen"></i>' },
  { id: 'storecredit', label: 'Store credit', icon: '<i data-i="ticket"></i>' },
];

export const EXPENSE_CATEGORIES = ['Rent', 'Wages', 'Transport', 'ZESA / Electricity', 'Water', 'Airtime & Data', 'Stock purchase', 'Repairs', 'Rates & Licences', 'Food', 'Other'];

export const DEFAULT_CURRENCIES = [
  { code: 'USD', symbol: '$', rate: 1, on: true },
  { code: 'ZiG', symbol: 'ZiG ', rate: 26.8, on: true },
  { code: 'ZAR', symbol: 'R', rate: 18.5, on: false },
];
