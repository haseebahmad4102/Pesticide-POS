-- Sample data for demonstration only. Brand names, prices, people and companies are fictional.
-- Money is in paisa. Expiry dates are relative to today so alerts can be seen immediately.

INSERT OR IGNORE INTO products
 (name_en, name_ur, brand, category_id, active_ingredient, concentration, unit, barcode, purchase_price, selling_price, tax_rate, reorder_level) VALUES
 ('Imida 200 SL 250ml', 'امیڈا ۲۰۰ ایس ایل ۲۵۰ ملی لیٹر', 'Sample Kisan Agro', (SELECT id FROM categories WHERE name_en='Insecticide'), 'Imidacloprid', '200 g/L SL', 'Bottle', '8960000000011', 42000, 52000, 0, 10),
 ('Lambda 2.5 EC 500ml', 'لیمبڈا ۲.۵ ای سی ۵۰۰ ملی لیٹر', 'Sample GreenField', (SELECT id FROM categories WHERE name_en='Insecticide'), 'Lambda-cyhalothrin', '2.5% EC', 'Bottle', '8960000000028', 55000, 68000, 0, 8),
 ('Emamectin 1.9 EC 200ml', 'ایمامیکٹن ۱.۹ ای سی ۲۰۰ ملی لیٹر', 'Sample CropCare', (SELECT id FROM categories WHERE name_en='Insecticide'), 'Emamectin benzoate', '1.9% EC', 'Bottle', '8960000000035', 38000, 47000, 0, 12),
 ('Glyphosate 41 SL 1L', 'گلائفوسیٹ ۴۱ ایس ایل ۱ لیٹر', 'Sample GreenField', (SELECT id FROM categories WHERE name_en='Herbicide'), 'Glyphosate', '41% SL', 'Bottle', '8960000000042', 110000, 135000, 0, 15),
 ('Atrazine 38 SC 800ml', 'ایٹرازین ۳۸ ایس سی ۸۰۰ ملی لیٹر', 'Sample Kisan Agro', (SELECT id FROM categories WHERE name_en='Herbicide'), 'Atrazine', '38% SC', 'Bottle', '8960000000059', 76000, 92000, 0, 6),
 ('Mancozeb 80 WP 1kg', 'مینکوزیب ۸۰ ڈبلیو پی ۱ کلو', 'Sample CropCare', (SELECT id FROM categories WHERE name_en='Fungicide'), 'Mancozeb', '80% WP', 'Pack', '8960000000066', 130000, 158000, 0, 5),
 ('Difenoconazole 250 EC 100ml', 'ڈائفینوکونازول ۲۵۰ ای سی ۱۰۰ ملی لیٹر', 'Sample AgriShield', (SELECT id FROM categories WHERE name_en='Fungicide'), 'Difenoconazole', '250 g/L EC', 'Bottle', '8960000000073', 48000, 60000, 0, 10),
 ('Zinc Sulphate 33% 3kg', 'زنک سلفیٹ ۳۳ فیصد ۳ کلو', 'Sample SoilPlus', (SELECT id FROM categories WHERE name_en='Micronutrient'), 'Zinc sulphate', '33% Zn', 'Bag', '8960000000080', 98000, 118000, 18, 10),
 ('Rat Bait Pellets 100g', 'چوہے مار گولیاں ۱۰۰ گرام', 'Sample AgriShield', (SELECT id FROM categories WHERE name_en='Rodenticide'), 'Bromadiolone', '0.005%', 'Pack', '8960000000097', 9000, 13000, 18, 20),
 ('Seed Dresser 70 WS 100g', 'بیج کی دوا ۷۰ ڈبلیو ایس ۱۰۰ گرام', 'Sample Kisan Agro', (SELECT id FROM categories WHERE name_en='Seed Treatment'), 'Thiamethoxam', '70% WS', 'Pack', '8960000000103', 62000, 76000, 0, 8);

INSERT OR IGNORE INTO batches (product_id, batch_no, mfg_date, expiry_date, purchase_price, quantity)
SELECT p.id, v.batch_no, date('now','localtime', v.mfg), date('now','localtime', v.exp), p.purchase_price, v.qty
FROM (
  SELECT '8960000000011' AS barcode, 'IM-A101' AS batch_no, '-6 months' AS mfg, '+18 months' AS exp, 40 AS qty
  UNION ALL SELECT '8960000000028', 'LC-B207', '-8 months', '+16 months', 25
  UNION ALL SELECT '8960000000035', 'EM-C033', '-20 months', '+45 days', 14
  UNION ALL SELECT '8960000000042', 'GL-D550', '-22 months', '+75 days', 60
  UNION ALL SELECT '8960000000059', 'AT-E012', '-10 months', '+14 months', 4
  UNION ALL SELECT '8960000000066', 'MZ-F808', '-26 months', '-10 days', 3
  UNION ALL SELECT '8960000000066', 'MZ-F901', '-2 months', '+22 months', 12
  UNION ALL SELECT '8960000000073', 'DF-G114', '-5 months', '+19 months', 30
  UNION ALL SELECT '8960000000080', 'ZN-H220', '-1 months', '+35 months', 22
  UNION ALL SELECT '8960000000097', 'RB-J045', '-4 months', '+20 months', 75
  UNION ALL SELECT '8960000000103', 'SD-K316', '-7 months', '+17 months', 18
) v JOIN products p ON p.barcode = v.barcode;

INSERT INTO stock_movements (batch_id, product_id, quantity, type, reason)
SELECT id, product_id, quantity, 'opening', 'Sample data' FROM batches
WHERE id NOT IN (SELECT batch_id FROM stock_movements);

INSERT INTO customers (name_en, name_ur, phone, address, credit_limit)
SELECT * FROM (
  SELECT 'Sample Farmer Akram' AS a, 'نمونہ کسان اکرم' AS b, '0300-0000001' AS c, 'Chak 12' AS d, 10000000 AS e
  UNION ALL SELECT 'Sample Farmer Bashir', 'نمونہ کسان بشیر', '0300-0000002', 'Basti Noor', 5000000
) WHERE NOT EXISTS (SELECT 1 FROM customers WHERE name_en LIKE 'Sample Farmer%');

INSERT INTO suppliers (name_en, name_ur, phone, address)
SELECT 'Sample Agro Distributors', 'نمونہ ایگرو ڈسٹری بیوٹرز', '061-0000000', 'Multan'
WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name_en = 'Sample Agro Distributors');

INSERT OR IGNORE INTO lease_assets (code, name_en, name_ur, type, total_qty, daily_rate, security_deposit, late_fee_per_day) VALUES
 ('SPR-01', 'Knapsack Sprayer 16L', 'کندھے والی سپرے مشین ۱۶ لیٹر', 'sprayer', 5, 20000, 300000, 10000),
 ('PWR-01', 'Power Sprayer', 'انجن والی سپرے مشین', 'sprayer', 2, 80000, 1500000, 40000),
 ('TNK-01', 'Water Tank 500L', 'پانی کی ٹینکی ۵۰۰ لیٹر', 'tank', 3, 30000, 500000, 15000),
 ('CNT-01', 'Mixing Drum 100L', 'مکسنگ ڈرم ۱۰۰ لیٹر', 'container', 10, 5000, 100000, 3000);
