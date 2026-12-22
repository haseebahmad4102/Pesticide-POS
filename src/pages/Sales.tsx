// Invoice history, reprinting and sales returns with credit notes.
import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { addDays, isoDate, num, qty, rupees } from '../lib/format'
import { Badge, Button, Field, Modal, Page, Table, Tabs, TextField, useAction, useLoad } from '../components/ui'
import { printA4, printReceipt, savePdf } from '../print/print'
import { creditNote, invoiceA4 } from '../print/documents'
import type { Key } from '../i18n/strings'

export function Sales() {
  const { t, money, can, settings, fail } = useApp()
  const [tab, setTab] = useState<'invoices' | 'returns'>('invoices')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState(addDays(-30))
  const [to, setTo] = useState(isoDate())
  const [open, setOpen] = useState<any>(null)
  const [rows, reload] = useLoad<any[]>(() => call('sales.list', { search, from: search ? '' : from, to: search ? '' : to }), [], [search, from, to])
  const [returns, reloadReturns] = useLoad<any[]>(() => (can('returns') ? call('returns.list') : Promise.resolve([])), [])

  const openSale = (id: number) => call('sales.get', { id }).then(setOpen).catch(fail)
  const noteHtml = async (id: number) => creditNote(await call('returns.get', { id }), settings)

  return (
    <Page title={t('nav_sales')}>
      {can('returns') && (
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            ['invoices', t('invoices')],
            ['returns', t('returns')],
          ]}
        />
      )}
      {tab === 'invoices' ? (
        <>
          <div className="mb-3 flex flex-wrap gap-3">
            <TextField label={t('search')} value={search} onChange={setSearch} placeholder={t('invoice_no')} />
            <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
            <TextField label={t('to')} type="date" value={to} onChange={setTo} />
          </div>
          <Table
            rows={rows}
            onRowClick={(r) => openSale(r.id)}
            columns={[
              { header: t('invoice_no'), cell: (r) => <span className="ltr">{r.invoice_no}</span> },
              { header: t('date'), cell: (r) => <span className="ltr">{r.created_at}</span> },
              { header: t('customer'), cell: (r) => r.customer_name || t('walk_in') },
              { header: t('payment_mode'), cell: (r) => t(`pay_${r.payment_mode}` as Key) },
              { header: t('cashier'), cell: (r) => r.username },
              { header: t('total'), end: true, cell: (r) => <span className="ltr">{money(r.total)}</span> },
              { header: t('returned'), end: true, cell: (r) => (r.returned ? <Badge tone="amber">{rupees(r.returned)}</Badge> : '—') },
            ]}
          />
        </>
      ) : (
        <Table
          rows={returns}
          columns={[
            { header: t('credit_note_no'), cell: (r) => <span className="ltr">{r.credit_note_no}</span> },
            { header: t('invoice_no'), cell: (r) => <span className="ltr">{r.invoice_no}</span> },
            { header: t('date'), cell: (r) => <span className="ltr">{r.created_at}</span> },
            { header: t('customer'), cell: (r) => r.customer_name || t('walk_in') },
            { header: t('total'), end: true, cell: (r) => <span className="ltr">{money(r.total)}</span> },
            {
              header: t('actions'),
              cell: (r) => (
                <div className="flex gap-2">
                  <Button small onClick={() => noteHtml(r.id).then((h) => printA4(h, settings)).catch(fail)}>
                    {t('print')}
                  </Button>
                  <Button small variant="secondary" onClick={() => noteHtml(r.id).then((h) => savePdf(h, r.credit_note_no)).catch(fail)}>
                    {t('save_pdf')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}
      {open && (
        <InvoiceModal
          sale={open}
          onClose={() => setOpen(null)}
          onReturned={() => {
            setOpen(null)
            reload()
            reloadReturns()
          }}
        />
      )}
    </Page>
  )
}

function InvoiceModal({ sale, onClose, onReturned }: { sale: any; onClose: () => void; onReturned: () => void }) {
  const { t, pick, money, can, settings, toast, fail } = useApp()
  const [returning, setReturning] = useState(false)
  const [entry, setEntry] = useState<Record<number, { qty: string; restock: boolean }>>({})
  const [method, setMethod] = useState('auto')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState<any>(null)
  const [busy, run] = useAction()

  const left = (i: any) => Math.round((i.quantity - i.returned_qty) * 1000) / 1000
  const anyLeft = sale.items.some((i: any) => left(i) > 0)

  const submit = () =>
    run(async () => {
      const items = sale.items
        .filter((i: any) => num(entry[i.id]?.qty ?? '') > 0)
        .map((i: any) => ({ sale_item_id: i.id, quantity: num(entry[i.id].qty), restock: entry[i.id].restock }))
      const result = await call('returns.create', { sale_id: sale.id, items, refund_method: method, reason })
      setNote(await call('returns.get', { id: result.id }))
      toast(t('return_done', result.credit_note_no))
    })

  if (note)
    return (
      <Modal title={t('return_done', note.credit_note_no)} onClose={onReturned}>
        <div className="space-y-2 text-lg">
          <div>
            {t('total')}: <b className="ltr">{money(note.total)}</b>
          </div>
          <div>
            {t('khata_adjusted')}: <b className="ltr">{money(note.khata_adjusted)}</b>
          </div>
          <div>
            {t('cash_refunded')}: <b className="ltr">{money(note.cash_refunded)}</b>
          </div>
          <div className="flex gap-3 pt-3">
            <Button onClick={() => printA4(creditNote(note, settings), settings).catch(fail)}>{t('print')}</Button>
            <Button variant="secondary" onClick={() => savePdf(creditNote(note, settings), note.credit_note_no).catch(fail)}>
              {t('save_pdf')}
            </Button>
            <Button variant="secondary" onClick={onReturned}>
              {t('close')}
            </Button>
          </div>
        </div>
      </Modal>
    )

  return (
    <Modal
      wide
      title={`${t('invoice')} ${sale.invoice_no}`}
      onClose={onClose}
      footer={
        returning ? (
          <>
            <Button variant="secondary" onClick={() => setReturning(false)}>
              {t('cancel')}
            </Button>
            <Button onClick={submit} disabled={busy}>
              {t('create_return')}
            </Button>
          </>
        ) : (
          <>
            {can('returns') && anyLeft && (
              <Button variant="danger" onClick={() => setReturning(true)}>
                {t('return_items')}
              </Button>
            )}
            <Button onClick={() => printReceipt(sale, settings).catch(fail)}>{t('print_receipt')}</Button>
            <Button onClick={() => printA4(invoiceA4(sale, settings), settings).catch(fail)}>{t('print_a4')}</Button>
            <Button variant="secondary" onClick={() => savePdf(invoiceA4(sale, settings), sale.invoice_no).catch(fail)}>
              {t('save_pdf')}
            </Button>
          </>
        )
      }
    >
      <p className="mb-3">
        <span className="ltr">{sale.created_at}</span> · {sale.customer_id ? pick(sale.customer_en, sale.customer_ur) : t('walk_in')} ·{' '}
        {t(`pay_${sale.payment_mode}` as Key)} · {t('total')}: <b className="ltr">{money(sale.total)}</b> · {t('paid')}:{' '}
        <span className="ltr">{money(sale.paid)}</span>
      </p>
      <Table
        rows={sale.items}
        columns={[
          { header: t('product'), cell: (i: any) => pick(i.name_en, i.name_ur) },
          { header: t('batch_no'), cell: (i: any) => <span className="ltr">{i.batch_no}</span> },
          { header: t('sold_qty'), end: true, cell: (i: any) => qty(i.quantity) },
          { header: t('returned'), end: true, cell: (i: any) => qty(i.returned_qty) },
          { header: t('price'), end: true, cell: (i: any) => rupees(i.unit_price) },
          { header: t('total'), end: true, cell: (i: any) => rupees(i.total) },
          ...(returning
            ? [
                {
                  header: t('return_qty'),
                  cell: (i: any) => (
                    <input
                      className="input !w-24"
                      type="number"
                      min={0}
                      max={left(i)}
                      step="any"
                      disabled={left(i) <= 0}
                      aria-label={t('return_qty')}
                      value={entry[i.id]?.qty ?? ''}
                      onChange={(e) => setEntry({ ...entry, [i.id]: { restock: entry[i.id]?.restock ?? true, qty: e.target.value } })}
                    />
                  ),
                },
                {
                  header: t('restock'),
                  cell: (i: any) => (
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      aria-label={t('restock')}
                      checked={entry[i.id]?.restock ?? true}
                      onChange={(e) => setEntry({ ...entry, [i.id]: { qty: entry[i.id]?.qty ?? '', restock: e.target.checked } })}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {returning && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t('refund_method')}>
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="auto">{t('refund_auto')}</option>
              {sale.paid >= sale.total && <option value="cash">{t('refund_cash')}</option>}
              {sale.customer_id && <option value="khata">{t('refund_khata')}</option>}
            </select>
          </Field>
          <TextField label={t('reason')} value={reason} onChange={setReason} />
        </div>
      )}
    </Modal>
  )
}
