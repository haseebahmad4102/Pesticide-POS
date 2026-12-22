// Fast billing: barcode scanner friendly, keyboard shortcuts and large touch targets.
// All totals come from the backend (`sales.quote`).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { call, ApiError } from '../lib/api'
import { num, qty, rupees, toPaisa } from '../lib/format'
import { Button, Field, Modal, TextField, useAction, useLoad } from '../components/ui'
import { printA4, printReceipt, savePdf } from '../print/print'
import { invoiceA4 } from '../print/documents'
import type { Key } from '../i18n/strings'

// Only the best matches are shown as tiles; search or scan to reach any product.
const TILES = 60

interface CartLine {
  product_id: number
  name_en: string
  name_ur: string
  unit: string
  sellable: number
  quantity: string
  price: string
  discount: string
}

const MODES = ['cash', 'upi', 'card', 'credit'] as const

interface Bill {
  lines: CartLine[]
  customerId: number
  mode: (typeof MODES)[number]
  billDiscount: string
  draftId: number
}

const emptyBill = (): Bill => ({ lines: [], customerId: 0, mode: 'cash', billDiscount: '', draftId: 0 })

// The current bill survives navigating to another screen.
const load = (): Bill => {
  try {
    return { ...emptyBill(), ...JSON.parse(sessionStorage.getItem('bill') ?? '{}') }
  } catch {
    return emptyBill()
  }
}

export function Billing() {
  const { t, pick, money, can, settings, toast, fail, errorText, confirm } = useApp()
  const [bill, setBill] = useState<Bill>(load)
  const [search, setSearch] = useState('')
  const [highlight, setHighlight] = useState(0)
  const [tendered, setTendered] = useState('')
  const [paidNow, setPaidNow] = useState('')
  const [reference, setReference] = useState('')
  const [quote, setQuote] = useState<any>(null)
  const [quoteError, setQuoteError] = useState('')
  const [done, setDone] = useState<any>(null)
  const [showDrafts, setShowDrafts] = useState(false)
  const [busy, run] = useAction()
  const searchRef = useRef<HTMLInputElement>(null)
  const customerRef = useRef<HTMLSelectElement>(null)

  const [products, reloadProducts] = useLoad<any[]>(() => call('products.list', { search, limit: TILES }), [], [search])
  const [customers, reloadCustomers] = useLoad<any[]>(() => call('customers.list'), [])
  const [drafts, reloadDrafts] = useLoad<any[]>(() => call('drafts.list'), [])

  const canEditPrice = can('sales.discount')
  const patch = (p: Partial<Bill>) => setBill((b) => ({ ...b, ...p }))
  const patchLine = (i: number, p: Partial<CartLine>) =>
    setBill((b) => ({ ...b, lines: b.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) }))

  useEffect(() => sessionStorage.setItem('bill', JSON.stringify(bill)), [bill])
  useEffect(() => setHighlight(0), [search])

  const request = useMemo(
    () => ({
      items: bill.lines.map((l) => ({
        product_id: l.product_id,
        quantity: num(l.quantity),
        discount: toPaisa(l.discount),
        unit_price: toPaisa(l.price),
      })),
      customer_id: bill.customerId,
      payment_mode: bill.mode,
      bill_discount: toPaisa(bill.billDiscount),
    }),
    [bill],
  )

  // Recalculate totals shortly after the bill changes.
  const quoteSeq = useRef(0)
  useEffect(() => {
    const mine = ++quoteSeq.current
    setQuote(null)
    setQuoteError('')
    if (!request.items.length) return
    const timer = setTimeout(async () => {
      try {
        const result = await call('sales.quote', request)
        if (mine === quoteSeq.current) setQuote(result)
      } catch (e) {
        if (mine === quoteSeq.current) setQuoteError(errorText(e))
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [request, errorText])

  const addProduct = (p: any) => {
    setSearch('')
    searchRef.current?.focus()
    if (p.sellable <= 0) return toast(t('err_insufficient_stock', pick(p.name_en, p.name_ur)), 'error')
    setBill((b) => {
      const at = b.lines.findIndex((l) => l.product_id === p.id)
      if (at >= 0)
        return { ...b, lines: b.lines.map((l, i) => (i === at ? { ...l, quantity: qty(num(l.quantity) + 1) } : l)) }
      return {
        ...b,
        lines: [
          ...b.lines,
          {
            product_id: p.id,
            name_en: p.name_en,
            name_ur: p.name_ur,
            unit: p.unit,
            sellable: p.sellable,
            quantity: '1',
            price: String(p.selling_price / 100),
            discount: '',
          },
        ],
      }
    })
  }

  // Enter in the search box: an exact barcode wins, otherwise the highlighted result.
  const submitSearch = async () => {
    const text = search.trim()
    if (!text) return
    try {
      addProduct(await call('products.byBarcode', { barcode: text }))
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'barcode_not_found') return fail(e)
      const matches = await call<any[]>('products.list', { search: text }).catch(() => [])
      if (matches.length) addProduct(matches[Math.min(highlight, matches.length - 1)])
      else fail(e)
    }
  }

  const reset = () => {
    setBill(emptyBill())
    setTendered('')
    setPaidNow('')
    setReference('')
    setSearch('')
    searchRef.current?.focus()
  }

  const clearBill = async () => {
    if (bill.lines.length && (await confirm(t('clear_bill') + '?'))) reset()
  }

  const complete = () =>
    run(async () => {
      if (!quote) {
        if (quoteError) toast(quoteError, 'error')
        return
      }
      const created = await call('sales.create', {
        ...request,
        draft_id: bill.draftId,
        payment_ref: reference,
        ...(bill.mode === 'cash' && tendered ? { tendered: toPaisa(tendered) } : {}),
        ...(bill.mode === 'credit' ? { paid: toPaisa(paidNow) } : {}),
      })
      const sale = await call('sales.get', { id: created.id })
      setDone(sale)
      reset()
      reloadProducts()
      reloadCustomers()
      reloadDrafts()
      if (settings.auto_print_receipt === '1') printReceipt(sale, settings, sale.payment_mode === 'cash').catch(fail)
    })

  const holdBill = () =>
    run(async () => {
      if (!bill.lines.length) return
      const customer = customers.find((c) => c.id === bill.customerId)
      const label = customer ? pick(customer.name_en, customer.name_ur) : pick(bill.lines[0].name_en, bill.lines[0].name_ur)
      await call('drafts.save', { id: bill.draftId, label, payload: { ...bill } })
      toast(t('saved'))
      reset()
      reloadDrafts()
    })

  // Keyboard shortcuts. A ref keeps the listener pointing at the latest handlers.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (done || showDrafts || document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const actions: Record<string, () => void> = {
      F2: () => searchRef.current?.select(),
      F3: () => customerRef.current?.focus(),
      F4: holdBill,
      F6: () => setShowDrafts(true),
      F7: () => patch({ mode: MODES[(MODES.indexOf(bill.mode) + 1) % MODES.length] }),
      F8: clearBill,
      F9: complete,
    }
    if (actions[e.key]) {
      e.preventDefault()
      actions[e.key]()
      return
    }
    // A barcode scanner types like a keyboard: send stray input to the search box.
    const target = e.target as HTMLElement
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))
      searchRef.current?.focus()
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', listener)
    searchRef.current?.focus()
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const lineTotal = (id: number) =>
    quote?.items.filter((i: any) => i.product_id === id).reduce((sum: number, i: any) => sum + i.total, 0)
  const customer = customers.find((c) => c.id === bill.customerId)
  const change = tendered && quote ? toPaisa(tendered) - quote.total : 0

  return (
    <div className="flex h-full flex-col gap-3 p-3 lg:flex-row">
      {/* Product search and tiles */}
      <section className="flex min-h-0 flex-1 flex-col lg:max-w-[45%]">
        <input
          ref={searchRef}
          className="input !py-3 text-lg"
          placeholder={t('scan_hint')}
          value={search}
          dir="auto"
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitSearch()
            else if (e.key === 'ArrowDown') setHighlight((h) => Math.min(h + 1, products.length - 1))
            else if (e.key === 'ArrowUp') setHighlight((h) => Math.max(h - 1, 0))
            else if (e.key === 'Escape') setSearch('')
          }}
        />
        <div className="mt-3 grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto xl:grid-cols-3">
          {products.map((p, i) => (
            <button
              type="button"
              key={p.id}
              onClick={() => addProduct(p)}
              className={`card flex flex-col p-2 text-start hover:border-emerald-500 ${
                search && i === highlight ? '!border-emerald-500 ring-2 ring-emerald-500' : ''
              } ${p.sellable <= 0 ? 'opacity-50' : ''}`}
            >
              {p.image && <img src={p.image} alt="" className="mb-1 h-20 w-full object-contain" />}
              <span className="font-medium leading-snug">{pick(p.name_en, p.name_ur)}</span>
              <span className="text-xs text-slate-500">{p.active_ingredient}</span>
              <span className="mt-1 flex justify-between text-sm">
                <span className="ltr font-semibold text-emerald-700 dark:text-emerald-400">{money(p.selling_price)}</span>
                <span className={p.sellable <= p.reorder_level ? 'text-amber-600' : 'text-slate-500'}>
                  {p.sellable > 0 ? `${t('stock')}: ${qty(p.sellable)}` : t('out_of_stock')}
                </span>
              </span>
            </button>
          ))}
          {products.length === TILES && <p className="col-span-full py-2 text-center text-sm text-slate-500">{t('showing_first', String(TILES))}</p>}
        </div>
      </section>

      {/* Bill */}
      <section className="card flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-2 dark:border-slate-800">
          <h1 className="text-lg font-bold">{t('cart')}</h1>
          <div className="flex gap-2">
            <Button small variant="secondary" onClick={() => setShowDrafts(true)}>
              {t('drafts')} ({drafts.length})
            </Button>
            <Button small variant="secondary" onClick={holdBill} disabled={!bill.lines.length}>
              {t('hold_bill')}
            </Button>
            <Button small variant="ghost" onClick={clearBill} disabled={!bill.lines.length}>
              {t('clear_bill')}
            </Button>
          </div>
        </div>

        <div className="min-h-[7rem] flex-1 overflow-y-auto">
          {bill.lines.length === 0 && <p className="p-8 text-center text-slate-500">{t('cart_empty')}</p>}
          {bill.lines.map((l, i) => (
            <div key={l.product_id} className="border-b border-slate-100 p-2 dark:border-slate-800">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{pick(l.name_en, l.name_ur)}</span>
                <span className="ltr whitespace-nowrap font-semibold">{lineTotal(l.product_id) !== undefined && quote ? rupees(lineTotal(l.product_id)) : '…'}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <div className="ltr flex items-center gap-1">
                  <Button small variant="secondary" onClick={() => patchLine(i, { quantity: qty(Math.max(1, num(l.quantity) - 1)) })}>
                    −
                  </Button>
                  <input
                    className="input !w-16 !px-1 !py-1 text-center"
                    type="number"
                    step="any"
                    min={0}
                    value={l.quantity}
                    aria-label={t('quantity')}
                    onChange={(e) => patchLine(i, { quantity: e.target.value })}
                  />
                  <Button small variant="secondary" onClick={() => patchLine(i, { quantity: qty(num(l.quantity) + 1) })}>
                    +
                  </Button>
                </div>
                <label className="flex items-center gap-1">
                  {t('price')}
                  <input className="input !w-24 !py-1" type="number" step="any" min={0} value={l.price} disabled={!canEditPrice} onChange={(e) => patchLine(i, { price: e.target.value })} />
                </label>
                <label className="flex items-center gap-1">
                  {t('line_discount')}
                  <input className="input !w-20 !py-1" type="number" step="any" min={0} value={l.discount} onChange={(e) => patchLine(i, { discount: e.target.value })} />
                </label>
                <Button small variant="ghost" className="ms-auto text-red-600" aria-label={t('delete')} onClick={() => patch({ lines: bill.lines.filter((_, j) => j !== i) })}>
                  ✕
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="max-h-[65%] space-y-2 overflow-y-auto border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="grid grid-cols-2 gap-2">
            <Field label={`${t('customer')} (F3)`}>
              <select ref={customerRef} className="input" value={bill.customerId} onChange={(e) => patch({ customerId: Number(e.target.value) })}>
                <option value={0}>{t('walk_in')}</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {pick(c.name_en, c.name_ur)} {c.phone && `· ${c.phone}`}
                  </option>
                ))}
              </select>
              {customer && customer.balance !== 0 && (
                <span className="text-xs text-amber-600">
                  {t('balance')}: <span className="ltr">{money(customer.balance)}</span>
                </span>
              )}
            </Field>
            <TextField label={t('bill_discount')} type="number" value={bill.billDiscount} onChange={(v) => patch({ billDiscount: v })} />
          </div>

          <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label={t('payment_mode')}>
            {MODES.map((m) => (
              <button
                type="button"
                key={m}
                role="radio"
                aria-checked={bill.mode === m}
                onClick={() => patch({ mode: m })}
                className={`btn !px-1 text-sm ${bill.mode === m ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-700'}`}
              >
                {t(`pay_${m}` as Key)}
              </button>
            ))}
          </div>

          {bill.mode === 'cash' && (
            <div className="grid grid-cols-2 items-end gap-2">
              <TextField label={t('tendered')} type="number" value={tendered} onChange={setTendered} />
              <div className="pb-2">
                {t('change_due')}: <b className={`ltr ${change < 0 ? 'text-red-600' : ''}`}>{tendered && quote ? money(change) : '—'}</b>
              </div>
            </div>
          )}
          {(bill.mode === 'upi' || bill.mode === 'card') && <TextField label={t('payment_ref')} value={reference} onChange={setReference} />}
          {bill.mode === 'credit' && <TextField label={t('paid_now')} type="number" value={paidNow} onChange={setPaidNow} />}

          {quoteError && <p className="rounded-lg bg-red-100 px-3 py-2 text-red-800 dark:bg-red-900/40 dark:text-red-200">{quoteError}</p>}

          <div className="flex items-end justify-between gap-3">
            <div className="text-sm text-slate-600 dark:text-slate-400">
              <div>
                {t('subtotal')}: <span className="ltr">{rupees(quote?.gross)}</span>
              </div>
              <div>
                {t('discount')}: <span className="ltr">{rupees(quote?.discount)}</span>
              </div>
              <div>
                {t('tax')}: <span className="ltr">{rupees(quote?.tax_total)}</span>
              </div>
            </div>
            <div className="text-end">
              <div className="text-sm">{t('total')}</div>
              <div className="ltr text-3xl font-bold text-emerald-700 dark:text-emerald-400">{money(quote?.total)}</div>
            </div>
          </div>
          <Button className="w-full !py-3 text-lg" disabled={!quote || busy} onClick={complete}>
            {t('complete_sale')}
          </Button>
        </div>
      </section>

      {done && (
        <Modal title={t('sale_done', done.invoice_no)} onClose={() => setDone(null)}>
          <div className="text-center">
            <div className="ltr mb-1 text-3xl font-bold">{money(done.total)}</div>
            {done.payment_mode === 'cash' && done.tendered > done.total && (
              <div className="mb-3 text-xl">
                {t('change_due')}: <span className="ltr">{money(done.tendered - done.total)}</span>
              </div>
            )}
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <Button onClick={() => printReceipt(done, settings, done.payment_mode === 'cash').catch(fail)}>{t('print_receipt')}</Button>
              <Button onClick={() => printA4(invoiceA4(done, settings), settings).catch(fail)}>{t('print_a4')}</Button>
              <Button variant="secondary" onClick={() => savePdf(invoiceA4(done, settings), done.invoice_no).catch(fail)}>
                {t('save_pdf')}
              </Button>
              <Button variant="secondary" autoFocus onClick={() => setDone(null)}>
                {t('new_bill')}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {showDrafts && (
        <Modal title={t('drafts')} onClose={() => setShowDrafts(false)}>
          {drafts.length === 0 && <p>{t('no_data')}</p>}
          {drafts.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 border-b border-slate-200 py-2 dark:border-slate-800">
              <span>
                {d.label} <span className="ltr text-sm text-slate-500">{d.created_at}</span>
              </span>
              <span className="flex gap-2">
                <Button
                  small
                  onClick={async () => {
                    if (bill.lines.length && !(await confirm(t('clear_bill') + '?'))) return
                    setBill({ ...emptyBill(), ...d.payload, draftId: d.id })
                    setShowDrafts(false)
                  }}
                >
                  {t('resume')}
                </Button>
                <Button
                  small
                  variant="danger"
                  onClick={() =>
                    run(async () => {
                      await call('drafts.delete', { id: d.id })
                      if (bill.draftId === d.id) patch({ draftId: 0 })
                      await reloadDrafts()
                    })
                  }
                >
                  {t('delete')}
                </Button>
              </span>
            </div>
          ))}
        </Modal>
      )}
    </div>
  )
}
