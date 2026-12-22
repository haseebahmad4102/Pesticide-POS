-- Pesticide POS database schema (SQLite)
-- Money columns are INTEGER paisa (1 rupee = 100 paisa). Quantities are REAL (3 decimals).
-- Dates are TEXT 'YYYY-MM-DD', timestamps 'YYYY-MM-DD HH:MM:SS' in local time.
-- branch_id is present on transactional tables so multi-branch support can be added later.

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_ur TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier','inventory')),
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  username TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL UNIQUE,
  name_ur TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_ur TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id),
  active_ingredient TEXT NOT NULL DEFAULT '',
  concentration TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'Bottle',
  barcode TEXT UNIQUE,
  purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  selling_price INTEGER NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  tax_rate REAL NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  reorder_level REAL NOT NULL DEFAULT 0,
  image TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name_en);

CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id),
  batch_no TEXT NOT NULL,
  mfg_date TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL DEFAULT '',
  purchase_price INTEGER NOT NULL DEFAULT 0,
  quantity REAL NOT NULL DEFAULT 0 CHECK (quantity >= -0.0005),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (product_id, branch_id, batch_no)
);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches(expiry_date);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES batches(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity REAL NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('opening','purchase','sale','return','adjustment')),
  ref_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL DEFAULT '',
  name_ur TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  cnic TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  credit_limit INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Khata. Positive amount = customer owes the shop more; negative = customer paid / was credited.
CREATE TABLE IF NOT EXISTS customer_ledger (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  branch_id INTEGER NOT NULL DEFAULT 1,
  type TEXT NOT NULL CHECK (type IN ('opening','sale','payment','return','lease')),
  amount INTEGER NOT NULL,
  ref_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cledger ON customer_ledger(customer_id);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL DEFAULT '',
  name_ur TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  ntn TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Positive amount = shop owes the supplier more.
CREATE TABLE IF NOT EXISTS supplier_ledger (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  branch_id INTEGER NOT NULL DEFAULT 1,
  type TEXT NOT NULL CHECK (type IN ('opening','purchase','payment')),
  amount INTEGER NOT NULL,
  ref_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL DEFAULT 1,
  purchase_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  supplier_invoice TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL,
  tax_total INTEGER NOT NULL,
  total INTEGER NOT NULL,
  paid INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  batch_id INTEGER NOT NULL REFERENCES batches(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost INTEGER NOT NULL,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL DEFAULT 1,
  invoice_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('cash','upi','card','credit')),
  payment_ref TEXT NOT NULL DEFAULT '',
  gross INTEGER NOT NULL,          -- sum of qty * price before discounts
  discount INTEGER NOT NULL,       -- line + bill discounts
  taxable INTEGER NOT NULL,        -- value excluding tax after discounts
  tax_total INTEGER NOT NULL,
  total INTEGER NOT NULL,
  paid INTEGER NOT NULL,
  tendered INTEGER NOT NULL DEFAULT 0,
  tax_inclusive INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(created_at);

CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  batch_id INTEGER NOT NULL REFERENCES batches(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  total INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sale_returns (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL DEFAULT 1,
  credit_note_no TEXT NOT NULL UNIQUE,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  taxable INTEGER NOT NULL,
  tax_total INTEGER NOT NULL,
  total INTEGER NOT NULL,
  khata_adjusted INTEGER NOT NULL DEFAULT 0,
  cash_refunded INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sale_return_items (
  id INTEGER PRIMARY KEY,
  return_id INTEGER NOT NULL REFERENCES sale_returns(id),
  sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  taxable INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  total INTEGER NOT NULL,
  restocked INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_return_items_sale_item ON sale_return_items(sale_item_id);

CREATE TABLE IF NOT EXISTS lease_assets (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_ur TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'sprayer' CHECK (type IN ('sprayer','tank','container','other')),
  total_qty INTEGER NOT NULL DEFAULT 1 CHECK (total_qty >= 0),
  daily_rate INTEGER NOT NULL DEFAULT 0,
  security_deposit INTEGER NOT NULL DEFAULT 0,
  late_fee_per_day INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS leases (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL DEFAULT 1,
  lease_no TEXT NOT NULL UNIQUE,
  asset_id INTEGER NOT NULL REFERENCES lease_assets(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  start_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  daily_rate INTEGER NOT NULL,       -- per unit per day, frozen at lease time
  late_fee_per_day INTEGER NOT NULL, -- per unit per late day
  deposit INTEGER NOT NULL,          -- total deposit collected
  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing','returned')),
  returned_date TEXT,
  days_charged INTEGER,
  late_days INTEGER,
  rent INTEGER,
  late_fee INTEGER,
  damage_charge INTEGER,
  amount_collected INTEGER,   -- paid by customer at return, above the deposit
  amount_to_khata INTEGER,    -- unpaid balance moved to khata
  deposit_refunded INTEGER,
  condition_note TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Mobile web app sync.
CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Actions received from the phone; the primary key guarantees each is applied only once.
CREATE TABLE IF NOT EXISTS sync_applied (
  action_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  customer_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

INSERT OR IGNORE INTO branches (id, name_en, name_ur) VALUES (1, 'Main Branch', 'مرکزی شاخ');

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('shop_name_en', 'My Pesticide Store'),
  ('shop_name_ur', 'میرا زرعی ادویات اسٹور'),
  ('shop_address_en', 'Main Bazaar, Multan'),
  ('shop_address_ur', 'مین بازار، ملتان'),
  ('shop_phone', ''),
  ('shop_ntn', ''),
  ('shop_strn', ''),
  ('currency_symbol', 'Rs'),
  ('tax_inclusive', '0'),
  ('cashier_max_discount_percent', '5'),
  ('expiry_alert_days', '90'),
  ('invoice_footer_en', 'Thank you for your business. Keep pesticides away from children.'),
  ('invoice_footer_ur', 'خریداری کا شکریہ۔ زرعی ادویات بچوں کی پہنچ سے دور رکھیں۔'),
  ('invoice_language', 'both'),
  ('printer_mode', 'system'),
  ('receipt_printer', ''),
  ('a4_printer', ''),
  ('receipt_width_mm', '80'),
  ('network_printer_host', ''),
  ('network_printer_port', '9100'),
  ('open_cash_drawer', '0'),
  ('auto_print_receipt', '0');

INSERT OR IGNORE INTO categories (name_en, name_ur) VALUES
  ('Insecticide', 'کیڑے مار دوا'),
  ('Herbicide', 'جڑی بوٹی مار دوا'),
  ('Fungicide', 'پھپھوندی کش دوا'),
  ('Rodenticide', 'چوہے مار دوا'),
  ('Plant Growth Regulator', 'نشوونما کی دوا'),
  ('Micronutrient', 'خرد غذائی اجزاء'),
  ('Fertilizer', 'کھاد'),
  ('Seed Treatment', 'بیج کی دوا'),
  ('Equipment', 'آلات');
