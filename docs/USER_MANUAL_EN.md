# Pesticide POS — User Manual

## 1. Signing in
Enter your username and password. At first sign-in you must choose your own password. Five wrong attempts
lock the account for five minutes.

**Language:** press the **اردو / English** button at the top (or `Ctrl + L`). The whole screen switches,
including right-to-left layout for Urdu. **Dark mode:** 🌙 button. **Large touch buttons:** Settings.

## 2. Roles

| Task | Admin | Manager | Cashier | Inventory |
|---|:-:|:-:|:-:|:-:|
| Billing, returns, customers, leases | ✔ | ✔ | ✔ | |
| Change prices, give large discounts | ✔ | ✔ | | |
| Add / edit products, purchases | ✔ | ✔ | | ✔ |
| Stock adjustment | ✔ | ✔ | | ✔ |
| Reports, activity log, backup | ✔ | ✔ | | |
| Users, settings, restore | ✔ | | | |

## 3. Products
**Products → Add product.** Enter English and Urdu names, brand, category, active ingredient, concentration,
unit, prices, tax %, reorder level and a picture. Leave the barcode empty to generate one.
To add the first stock, fill **Batch No**, dates and **Quantity received**.
Later stock should be entered through **Purchases** so supplier accounts stay correct.
**Barcode labels:** press *Barcode labels* on a product, choose how many, Code 128 or QR, then print.
A product with stock cannot be deleted; adjust the stock to zero first.

## 4. Billing (New Sale)
1. Scan the barcode, or type a name / ingredient and press **Enter** (arrow keys choose a result), or tap a tile.
2. Change quantity with − / + or by typing. Enter discounts per line or for the whole bill.
3. Choose **Walk-in** or a registered customer.
4. Choose payment: **Cash** (type cash received to see change), **UPI / mobile wallet** or **Card**
   (record the reference), or **Credit (Khata)** (customer required; you may enter a part payment).
5. Press **Complete sale (F9)**, then print a thermal receipt, A4 invoice or PDF.

Stock is taken from the batch that **expires first**. Expired batches are never sold.
UPI and card payments are only *recorded*; the software does not connect to a bank or wallet.

**Hold bill (F4)** saves an unfinished bill; **Held bills (F6)** brings it back.

| Key | Action | Key | Action |
|---|---|---|---|
| F1 | Shortcut list | F6 | Held bills |
| F2 | Product search | F7 | Change payment mode |
| F3 | Customer | F8 | Clear bill |
| F4 | Hold bill | F9 | Complete sale |
| F10 | Open New Sale | Ctrl+L | Language |

## 5. Invoices and returns
**Invoices & Returns** lists past bills; search by invoice number or customer. Open a bill to reprint it.
**Return items:** enter the quantity for each item. Untick **Back to stock** for damaged goods.
Refund method:
* **Reduce Khata first, rest in cash** (normal choice)
* **Cash** (only for fully paid bills)
* **Keep as Khata credit**

A **Credit Note** is created and can be printed.

## 6. Inventory and alerts
The 🔔 badge counts low stock, expired and soon-expiring batches, and overdue leases.
**Batches** shows stock batch by batch; **Adjust stock** records damage or counting differences with a reason.
**Stock history** shows every movement and who made it. The expiry warning period is set in Settings.

## 7. Customers and Khata
Add customers with English and/or Urdu name, phone, CNIC, address and credit limit (0 = no limit).
Only Admin or Manager can set credit limits or opening balances.
Open **Khata** to see every entry, receive a payment and print a statement.

## 8. Purchases and suppliers
**Purchases → New purchase:** choose the supplier, add products with batch number, manufacture and expiry
dates, quantity and unit cost, and enter the amount paid. The unpaid part is added to the supplier account.
Pay it later from **Suppliers → Khata**.

## 9. Leasing equipment
1. **Equipment** tab: set up sprayers, tanks and containers with rent per day, deposit and late fee.
2. **New lease:** choose customer, equipment, quantity, dates and deposit. The agreement prints for signature.
3. **Return equipment:** enter the return date, damage charge and condition. The screen shows rent, late fee,
   refund from deposit, or the amount the customer must still pay. Anything not collected goes to Khata.

Rent is charged per calendar day (minimum one day). The late fee is charged for each day after the due date,
in addition to rent.

## 10. Reports
Sales, Profit, Stock, Expiry, GST and Khata. Choose dates, then **Print**, **Save PDF** or **Export CSV**
(opens in Excel). Profit = sales without tax − cost of goods. The GST report is a working summary; confirm
figures with your tax adviser before filing.

## 11. Backup and restore
A backup is made automatically each day (last 14 kept). Use **Settings → Back up now** to copy to a USB drive.
**Restore** replaces all data with the backup after making a safety copy.

## 12. Users and activity log
Admins create users and reset passwords. The activity log records sign-ins, sales, returns, stock changes
and other actions.
