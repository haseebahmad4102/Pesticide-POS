// Builds self-contained HTML for every printed document: A4 invoice, thermal receipt, credit
// note, lease agreement / return receipt, statements, reports and barcode labels.
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'
import { strings, type Key } from '../i18n/strings'
import { rupees, qty } from '../lib/format'
import type { Settings } from '../context'

export type DocLang = 'en' | 'ur' | 'both'

export const docLang = (s: Settings): DocLang => (['en', 'ur', 'both'].includes(s.invoice_language) ? (s.invoice_language as DocLang) : 'both')

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// A label in the chosen document language(s).
function label(l: DocLang, key: Key, x?: [string, string]) {
  const [en, ur] = strings[key] as readonly [string, string]
  const E = esc(x ? en.replace('{x}', x[0]) : en)
  const U = `<span class="urdu" dir="rtl">${esc(x ? ur.replace('{x}', x[1]) : ur)}</span>`
  return l === 'en' ? E : l === 'ur' ? U : `${E} / ${U}`
}

// A data value that has both English and Urdu forms.
function both(l: DocLang, en?: string, ur?: string) {
  const U = ur ? `<span class="urdu" dir="rtl">${esc(ur)}</span>` : ''
  if (l === 'en') return esc(en) || U
  if (l === 'ur') return U || esc(en)
  return [esc(en), U].filter(Boolean).join('<br>')
}

// FONT_URL is replaced with the real location of the bundled font before printing.
const baseCss = `
@font-face { font-family: 'Jameel Noori Nastaleeq'; src: url('FONT_URL') format('truetype'), local('Jameel Noori Nastaleeq');
  unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF, U+200C-200F; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Jameel Noori Nastaleeq', 'Segoe UI', Arial, sans-serif; color: #000; background: #fff;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.urdu { font-family: 'Jameel Noori Nastaleeq', serif; line-height: 2; unicode-bidi: isolate; }
.ltr { direction: ltr; unicode-bidi: isolate; display: inline-block; }
.center { text-align: center; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: start; vertical-align: top; }
.num { text-align: end; white-space: nowrap; direction: ltr; }
`

function page(l: DocLang, css: string, body: string) {
  const dir = l === 'ur' ? 'rtl' : 'ltr'
  return `<!doctype html><html lang="${l === 'ur' ? 'ur' : 'en'}" dir="${dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src file: http: https:">
<style>${baseCss}${css}</style></head><body>${body}</body></html>`
}

const a4Css = `
@page { size: A4; margin: 12mm; }
body { font-size: 12px; line-height: 1.5; }
header { text-align: center; border-bottom: 2px solid #065f46; padding-bottom: 8px; margin-bottom: 10px; }
header h1 { font-size: 22px; color: #065f46; }
h2 { font-size: 16px; text-align: center; margin: 8px 0; }
.meta { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 24px; margin-bottom: 10px; }
.meta div { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px dotted #bbb; }
.items th { background: #ecfdf5; border: 1px solid #999; padding: 4px 6px; }
.items td { border: 1px solid #999; padding: 4px 6px; }
.totals { width: 55%; margin-inline-start: auto; margin-top: 8px; }
.totals td { padding: 2px 6px; border-bottom: 1px solid #ddd; }
.totals .grand td { font-size: 15px; font-weight: bold; border-top: 2px solid #000; }
footer { margin-top: 18px; text-align: center; }
.signs { display: flex; justify-content: space-between; margin-top: 50px; }
.signs div { width: 40%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
ol { padding-inline-start: 20px; margin-top: 10px; }
li { margin-bottom: 4px; }
`

function shopHeader(s: Settings, l: DocLang) {
  const contact = [
    s.shop_phone && `${label(l, 'phone')}: <span class="ltr">${esc(s.shop_phone)}</span>`,
    s.shop_ntn && `${label(l, 'shop_ntn')}: <span class="ltr">${esc(s.shop_ntn)}</span>`,
    s.shop_strn && `${label(l, 'shop_strn')}: <span class="ltr">${esc(s.shop_strn)}</span>`,
  ].filter(Boolean)
  return `<header><h1>${both(l, s.shop_name_en, s.shop_name_ur)}</h1>
<div>${both(l, s.shop_address_en, s.shop_address_ur)}</div><div>${contact.join(' &nbsp;|&nbsp; ')}</div></header>`
}

const footer = (s: Settings, l: DocLang) => `<footer>${both(l, s.invoice_footer_en, s.invoice_footer_ur)}</footer>`

const meta = (pairs: [string, string][]) =>
  `<div class="meta">${pairs.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('')}</div>`

const totals = (rows: [string, string, boolean?][]) =>
  `<table class="totals">${rows.map(([k, v, g]) => `<tr class="${g ? 'grand' : ''}"><td>${k}</td><td class="num">${v}</td></tr>`).join('')}</table>`

const table = (head: string[], rows: string[][], numeric: number[]) =>
  `<table class="items"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td class="${numeric.includes(i) ? 'num' : ''}">${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`

const ltr = (v: unknown) => `<span class="ltr">${esc(v)}</span>`

const modeKey = (m: string) => `pay_${m}` as Key

export function invoiceA4(sale: any, s: Settings) {
  const l = docLang(s)
  const cur = esc(s.currency_symbol || 'Rs')
  const money = (v: number) => `${cur} ${rupees(v)}`
  const rows = sale.items.map((i: any, n: number) => [
    String(n + 1),
    both(l, i.name_en, i.name_ur),
    `${ltr(i.batch_no)}<br>${ltr(i.expiry_date)}`,
    qty(i.quantity),
    rupees(i.unit_price),
    rupees(i.discount),
    rupees(i.tax),
    rupees(i.total),
  ])
  const due = sale.total - sale.paid
  return page(
    l,
    a4Css,
    `${shopHeader(s, l)}<h2>${label(l, 'sales_invoice')}</h2>
${meta([
  [label(l, 'invoice_no'), ltr(sale.invoice_no)],
  [label(l, 'date'), ltr(sale.created_at)],
  [label(l, 'customer'), sale.customer_id ? both(l, sale.customer_en, sale.customer_ur) : label(l, 'walk_in')],
  [label(l, 'phone'), ltr(sale.customer_phone || '—')],
  [label(l, 'payment_mode'), label(l, modeKey(sale.payment_mode))],
  [label(l, 'cashier'), esc(sale.username)],
])}
${table(
  ['#', label(l, 'product'), `${label(l, 'batch_no')}`, label(l, 'quantity'), label(l, 'price'), label(l, 'discount'), label(l, 'tax'), label(l, 'total')],
  rows,
  [3, 4, 5, 6, 7],
)}
${totals([
  [label(l, 'subtotal'), money(sale.gross)],
  [label(l, 'discount'), money(sale.discount)],
  [label(l, 'tax'), money(sale.tax_total)],
  [label(l, 'total'), money(sale.total), true],
  [label(l, 'paid'), money(sale.paid)],
  ...(due > 0 ? ([[label(l, 'balance'), money(due)]] as [string, string][]) : []),
  ...(sale.payment_mode === 'credit' && sale.customer_balance != null
    ? ([[label(l, 'khata_outstanding'), money(sale.customer_balance)]] as [string, string][])
    : []),
])}
${footer(s, l)}`,
  )
}

const receiptCss = (mm: number) => `
@page { margin: 0; }
html, body { width: ${mm === 58 ? 384 : 576}px; }
body { font-size: ${mm === 58 ? 19 : 22}px; line-height: 1.35; padding: 6px 8px; font-weight: 600; }
h1 { font-size: 1.35em; }
hr { border: 0; border-top: 2px dashed #000; margin: 6px 0; }
td { padding: 1px 0; }
.row { display: flex; justify-content: space-between; gap: 8px; }
.big { font-size: 1.3em; font-weight: 800; }
`

// Rendered at the printer's dot width: 576 px for 80 mm paper, 384 px for 58 mm.
export function receipt(sale: any, s: Settings) {
  const l = docLang(s)
  const mm = Number(s.receipt_width_mm) || 80
  const row = (k: string, v: string, cls = '') => `<div class="row ${cls}"><span>${k}</span><span class="ltr">${v}</span></div>`
  const items = sale.items
    .map(
      (i: any) => `<div>${both(l, i.name_en, i.name_ur)}</div>
${row(`<span class="ltr">${qty(i.quantity)} × ${rupees(i.unit_price)}${i.discount ? ` − ${rupees(i.discount)}` : ''}</span>`, rupees(i.total))}`,
    )
    .join('')
  return page(
    l,
    receiptCss(mm),
    `<div class="center"><h1>${both(l, s.shop_name_en, s.shop_name_ur)}</h1>
<div>${both(l, s.shop_address_en, s.shop_address_ur)}</div>${s.shop_phone ? ltr(s.shop_phone) : ''}</div><hr>
${row(label(l, 'invoice_no'), esc(sale.invoice_no))}
${row(label(l, 'date'), esc(sale.created_at))}
${sale.customer_id ? `<div class="row"><span>${label(l, 'customer')}</span><span>${both(l === 'both' ? 'ur' : l, sale.customer_en, sale.customer_ur)}</span></div>` : ''}
<hr>${items}<hr>
${row(label(l, 'subtotal'), rupees(sale.gross))}
${sale.discount ? row(label(l, 'discount'), rupees(sale.discount)) : ''}
${sale.tax_total ? row(label(l, 'tax'), rupees(sale.tax_total)) : ''}
${row(label(l, 'total'), `${esc(s.currency_symbol || 'Rs')} ${rupees(sale.total)}`, 'big')}
${sale.payment_mode === 'cash' && sale.tendered > sale.total ? row(label(l, 'tendered'), rupees(sale.tendered)) + row(label(l, 'change_due'), rupees(sale.tendered - sale.total)) : ''}
${sale.payment_mode === 'credit' ? row(label(l, 'paid'), rupees(sale.paid)) + row(label(l, 'khata_outstanding'), rupees(sale.customer_balance)) : ''}
<div class="row"><span>${label(l, 'payment_mode')}</span><span>${label(l, modeKey(sale.payment_mode))}</span></div><hr>
<div class="center">${both(l, s.invoice_footer_en, s.invoice_footer_ur)}</div>`,
  )
}

export function creditNote(note: any, s: Settings) {
  const l = docLang(s)
  const money = (v: number) => `${esc(s.currency_symbol || 'Rs')} ${rupees(v)}`
  return page(
    l,
    a4Css,
    `${shopHeader(s, l)}<h2>${label(l, 'credit_note')}</h2>
${meta([
  [label(l, 'credit_note_no'), ltr(note.credit_note_no)],
  [label(l, 'date'), ltr(note.created_at)],
  [label(l, 'invoice_no'), ltr(note.invoice_no)],
  [label(l, 'customer'), note.customer_name ? esc(note.customer_name) : label(l, 'walk_in')],
  [label(l, 'reason'), esc(note.reason || '—')],
  [label(l, 'cashier'), esc(note.username)],
])}
${table(
  [label(l, 'product'), label(l, 'batch_no'), label(l, 'return_qty'), label(l, 'price'), label(l, 'tax'), label(l, 'total')],
  note.items.map((i: any) => [both(l, i.name_en, i.name_ur), ltr(i.batch_no), qty(i.quantity), rupees(i.unit_price), rupees(i.tax), rupees(i.total)]),
  [2, 3, 4, 5],
)}
${totals([
  [label(l, 'tax'), money(note.tax_total)],
  [label(l, 'total'), money(note.total), true],
  [label(l, 'khata_adjusted'), money(note.khata_adjusted)],
  [label(l, 'cash_refunded'), money(note.cash_refunded)],
])}
<div class="signs"><div>${label(l, 'customer')}</div><div>${label(l, 'sign_shop')}</div></div>`,
  )
}

function leaseMeta(lease: any, l: DocLang): [string, string][] {
  return [
    [label(l, 'lease_no'), ltr(lease.lease_no)],
    [label(l, 'start_date'), ltr(lease.start_date)],
    [label(l, 'customer'), both(l, lease.customer_en, lease.customer_ur)],
    [label(l, 'due_date'), ltr(lease.due_date)],
    [label(l, 'phone'), ltr(lease.customer_phone || '—')],
    [label(l, 'cnic'), ltr(lease.customer_cnic || '—')],
    [label(l, 'equipment'), `${both(l, lease.asset_en, lease.asset_ur)} ${ltr(`(${lease.asset_code})`)}`],
    [label(l, 'quantity'), ltr(lease.quantity)],
  ]
}

export function leaseAgreement(lease: any, s: Settings) {
  const l = docLang(s)
  const money = (v: number) => `${esc(s.currency_symbol || 'Rs')} ${rupees(v)}`
  const terms: Key[] = ['term_1', 'term_2', 'term_3', 'term_4']
  const list = (lang: 'en' | 'ur') =>
    `<ol dir="${lang === 'ur' ? 'rtl' : 'ltr'}" class="${lang === 'ur' ? 'urdu' : ''}">${terms.map((k) => `<li>${esc(strings[k][lang === 'en' ? 0 : 1])}</li>`).join('')}</ol>`
  return page(
    l,
    a4Css,
    `${shopHeader(s, l)}<h2>${label(l, 'lease_agreement')}</h2>
${meta([...leaseMeta(lease, l), [label(l, 'address'), esc(lease.customer_address || '—')], [label(l, 'note'), esc(lease.note || '—')]])}
${totals([
  [label(l, 'daily_rate'), money(lease.daily_rate)],
  [label(l, 'late_fee_per_day'), money(lease.late_fee_per_day)],
  [label(l, 'security_deposit'), money(lease.deposit), true],
])}
${l !== 'ur' ? list('en') : ''}${l !== 'en' ? list('ur') : ''}
<div class="signs"><div>${label(l, 'sign_renter')}</div><div>${label(l, 'sign_shop')}</div></div>`,
  )
}

export function leaseReturnReceipt(lease: any, s: Settings) {
  const l = docLang(s)
  const money = (v: number) => `${esc(s.currency_symbol || 'Rs')} ${rupees(v)}`
  return page(
    l,
    a4Css,
    `${shopHeader(s, l)}<h2>${label(l, 'return_receipt')}</h2>
${meta([
  ...leaseMeta(lease, l),
  [label(l, 'returned_date'), ltr(lease.returned_date)],
  [label(l, 'condition_note'), esc(lease.condition_note || '—')],
  [label(l, 'days_charged'), ltr(lease.days_charged)],
  [label(l, 'late_days'), ltr(lease.late_days)],
])}
${totals([
  [label(l, 'rent'), money(lease.rent)],
  [label(l, 'late_fee'), money(lease.late_fee)],
  [label(l, 'damage_charge'), money(lease.damage_charge)],
  [label(l, 'total_charges'), money(lease.rent + lease.late_fee + lease.damage_charge), true],
  [label(l, 'security_deposit'), money(lease.deposit)],
  [label(l, 'deposit_refund'), money(lease.deposit_refunded)],
  [label(l, 'amount_collected'), money(lease.amount_collected)],
  [label(l, 'moved_to_khata'), money(lease.amount_to_khata)],
])}
<div class="signs"><div>${label(l, 'sign_renter')}</div><div>${label(l, 'sign_shop')}</div></div>`,
  )
}

export interface ReportColumn {
  key: Key
  numeric?: boolean
  value: (row: any, lang: DocLang) => string // plain text
}

// Generic tabular report, also used for Khata statements.
export function report(
  s: Settings,
  title: [Key, [string, string]?],
  subtitle: string,
  columns: ReportColumn[],
  rows: any[],
  summary: [Key, string][],
) {
  const l = docLang(s)
  return page(
    l,
    a4Css,
    `${shopHeader(s, l)}<h2>${label(l, title[0], title[1])}</h2><p class="center">${subtitle}</p>
${table(
  columns.map((c) => label(l, c.key)),
  rows.map((r) => columns.map((c) => esc(c.value(r, l)))),
  columns.flatMap((c, i) => (c.numeric ? [i] : [])),
)}
${summary.length ? totals(summary.map(([k, v]) => [label(l, k), esc(v)])) : ''}`,
  )
}

// Roll labels, 50 x 30 mm, one per page.
export async function barcodeLabels(product: any, count: number, type: 'code128' | 'qr', showPrice: boolean, s: Settings) {
  let image: string
  if (type === 'qr') {
    image = await QRCode.toDataURL(product.barcode, { margin: 0, width: 240 })
  } else {
    const canvas = document.createElement('canvas')
    JsBarcode(canvas, product.barcode, { format: 'CODE128', height: 60, width: 2, margin: 4, fontSize: 18 })
    image = canvas.toDataURL('image/png')
  }
  const one = `<div class="label"><div class="n">${esc(product.name_en)}</div>
${product.name_ur ? `<div class="n urdu" dir="rtl">${esc(product.name_ur)}</div>` : ''}
<img class="${type}" src="${image}">${type === 'qr' ? `<div class="n ltr">${esc(product.barcode)}</div>` : ''}
${showPrice ? `<div class="p">${esc(s.currency_symbol || 'Rs')} ${rupees(product.selling_price)}</div>` : ''}</div>`
  return page(
    'en',
    `@page { size: 50mm 30mm; margin: 0; }
.label { width: 50mm; height: 30mm; padding: 1mm; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: center; page-break-after: always; }
.n { font-size: 8px; white-space: nowrap; overflow: hidden; max-width: 100%; line-height: 1.5; }
.p { font-size: 10px; font-weight: bold; }
img.code128 { max-width: 46mm; max-height: 13mm; }
img.qr { height: 14mm; width: 14mm; }`,
    one.repeat(count),
  )
}
