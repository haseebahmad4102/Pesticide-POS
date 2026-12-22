import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { num, qty, rupees, toPaisa } from '../lib/format'
import { Button, Field, Modal, Page, Table, Tabs, TextField, useAction, useLoad } from '../components/ui'
import { PartyList } from './Parties'

interface Row {
  key: number
  product_id: number
  batch_no: string
  mfg_date: string
  expiry_date: string
  quantity: string
  unit_cost: string
  tax_rate: string
}

let rowKey = 0
const emptyRow = (): Row => ({ key: ++rowKey, product_id: 0, batch_no: '', mfg_date: '', expiry_date: '', quantity: '', unit_cost: '', tax_rate: '0' })

export function Purchases() {
  const { t, can } = useApp()
  const [tab, setTab] = useState<'new' | 'history' | 'suppliers'>('new')
  return (
    <Page title={t('nav_purchases')}>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ...(can('purchases') ? ([['new', t('new_purchase')], ['history', t('purchase_history')]] as ['new' | 'history', string][]) : []),
          ['suppliers', t('suppliers')],
        ]}
      />
      {tab === 'new' && <NewPurchase onSaved={() => setTab('history')} />}
      {tab === 'history' && <History />}
      {tab === 'suppliers' && <PartyList kind="suppliers" />}
    </Page>
  )
}

function NewPurchase({ onSaved }: { onSaved: () => void }) {
  const { t, pick, money, toast } = useApp()
  const [supplier, setSupplier] = useState(0)
  const [reference, setReference] = useState('')
  const [paid, setPaid] = useState('')
  const [rows, setRows] = useState<Row[]>([emptyRow()])
  const [busy, run] = useAction()
  const [suppliers] = useLoad<any[]>(() => call('suppliers.list'), [])

  const patch = (i: number, p: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const lineTotal = (r: Row) => {
    const line = Math.round(num(r.quantity) * toPaisa(r.unit_cost))
    return line + Math.round((line * num(r.tax_rate)) / 100)
  }
  const total = rows.reduce((sum, r) => sum + lineTotal(r), 0)

  const save = () =>
    run(async () => {
      const items = rows
        .filter((r) => r.product_id)
        .map(({ key: _key, ...r }) => ({ ...r, quantity: num(r.quantity), unit_cost: toPaisa(r.unit_cost), tax_rate: num(r.tax_rate) }))
      await call('purchases.create', { supplier_id: supplier, supplier_invoice: reference, paid: toPaisa(paid), items })
      toast(t('saved'))
      onSaved()
    })

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('supplier')}>
          <select className="input" value={supplier} onChange={(e) => setSupplier(Number(e.target.value))}>
            <option value={0}>{t('select_supplier')}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {pick(s.name_en, s.name_ur)}
              </option>
            ))}
          </select>
        </Field>
        <TextField label={t('supplier_invoice')} value={reference} onChange={setReference} />
        <TextField label={t('amount_paid')} type="number" value={paid} onChange={setPaid} />
      </div>
      {rows.map((r, i) => (
        <div key={r.key} className="card grid items-end gap-2 p-3 sm:grid-cols-4 xl:grid-cols-8">
          <ProductPicker
            onPick={(p) =>
              patch(i, {
                product_id: p?.id ?? 0,
                unit_cost: p ? String((p.purchase_price ?? 0) / 100) : '',
                tax_rate: String(p?.tax_rate ?? 0),
              })
            }
          />
          <TextField label={t('batch_no')} value={r.batch_no} onChange={(v) => patch(i, { batch_no: v })} />
          <TextField label={t('mfg_date')} type="date" value={r.mfg_date} onChange={(v) => patch(i, { mfg_date: v })} />
          <TextField label={t('expiry_date')} type="date" value={r.expiry_date} onChange={(v) => patch(i, { expiry_date: v })} />
          <TextField label={t('quantity')} type="number" value={r.quantity} onChange={(v) => patch(i, { quantity: v })} />
          <TextField label={t('unit_cost')} type="number" value={r.unit_cost} onChange={(v) => patch(i, { unit_cost: v })} />
          <div className="flex items-end gap-2">
            <TextField label={t('tax_rate')} type="number" value={r.tax_rate} onChange={(v) => patch(i, { tax_rate: v })} />
            <Button variant="ghost" className="text-red-600" aria-label={t('delete')} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              ✕
            </Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" onClick={() => setRows([...rows, emptyRow()])}>
          + {t('add_item')}
        </Button>
        <div className="text-xl">
          {t('total')}: <b className="ltr">{money(total)}</b>
        </div>
        <Button onClick={save} disabled={busy || !supplier || !rows.some((r) => r.product_id)}>
          {t('save_purchase')}
        </Button>
      </div>
    </div>
  )
}

// Search box plus the best matches, so any product can be chosen however many there are.
function ProductPicker({ onPick }: { onPick: (product: any | null) => void }) {
  const { t, pick } = useApp()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<any>(null)
  const [matches] = useLoad<any[]>(() => call('products.list', { search, limit: 50 }), [], [search])
  const options = chosen && !matches.some((p) => p.id === chosen.id) ? [chosen, ...matches] : matches
  return (
    <div className="space-y-1 sm:col-span-2">
      <TextField label={t('product')} value={search} onChange={setSearch} placeholder={t('product_search_hint')} />
      <select
        className="input"
        aria-label={t('select_product')}
        value={chosen?.id ?? 0}
        onChange={(e) => {
          const product = options.find((p) => p.id === Number(e.target.value)) ?? null
          setChosen(product)
          onPick(product)
        }}
      >
        <option value={0}>{t('select_product')}</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {pick(p.name_en, p.name_ur)}
          </option>
        ))}
      </select>
    </div>
  )
}

function History() {
  const { t, pick, money, fail } = useApp()
  const [rows] = useLoad<any[]>(() => call('purchases.list'), [])
  const [open, setOpen] = useState<any>(null)
  return (
    <>
      <Table
        rows={rows}
        onRowClick={(r) => call('purchases.get', { id: r.id }).then(setOpen).catch(fail)}
        columns={[
          { header: t('purchase_no'), cell: (r) => <span className="ltr">{r.purchase_no}</span> },
          { header: t('date'), cell: (r) => <span className="ltr">{r.created_at}</span> },
          { header: t('supplier'), cell: (r) => pick(r.supplier_en, r.supplier_ur) },
          { header: t('supplier_invoice'), cell: (r) => r.supplier_invoice },
          { header: t('total'), end: true, cell: (r) => <span className="ltr">{money(r.total)}</span> },
          { header: t('paid'), end: true, cell: (r) => <span className="ltr">{money(r.paid)}</span> },
        ]}
      />
      {open && (
        <Modal wide title={`${open.purchase_no} — ${pick(open.supplier_en, open.supplier_ur)}`} onClose={() => setOpen(null)}>
          <Table
            rows={open.items}
            columns={[
              { header: t('product'), cell: (i: any) => pick(i.name_en, i.name_ur) },
              { header: t('batch_no'), cell: (i: any) => <span className="ltr">{i.batch_no}</span> },
              { header: t('expiry_date'), cell: (i: any) => <span className="ltr">{i.expiry_date || '—'}</span> },
              { header: t('quantity'), end: true, cell: (i: any) => qty(i.quantity) },
              { header: t('unit_cost'), end: true, cell: (i: any) => rupees(i.unit_cost) },
              { header: t('tax'), end: true, cell: (i: any) => rupees(i.tax) },
              { header: t('total'), end: true, cell: (i: any) => rupees(i.total) },
            ]}
          />
        </Modal>
      )}
    </>
  )
}
