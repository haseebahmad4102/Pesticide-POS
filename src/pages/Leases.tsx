// Leasing of spray machines, tanks and containers.
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { addDays, fromPaisa, isoDate, num, toPaisa } from '../lib/format'
import { Badge, Button, Field, Modal, Page, Table, Tabs, TextField, useAction, useLoad } from '../components/ui'
import { printA4, savePdf } from '../print/print'
import { leaseAgreement, leaseReturnReceipt } from '../print/documents'
import { PartyForm } from './Parties'
import type { Key } from '../i18n/strings'

type Tab = 'ongoing' | 'overdue' | 'returned' | 'all' | 'assets'
const TYPES = ['sprayer', 'tank', 'container', 'other']

export function Leases() {
  const { t, pick, money, user, settings, fail } = useApp()
  const [tab, setTab] = useState<Tab>('ongoing')
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [returning, setReturning] = useState<any>(null)
  const [asset, setAsset] = useState<any>(null)
  const [rows, reload] = useLoad<any[]>(() => call('leases.list', { status: tab === 'assets' ? 'all' : tab, search }), [], [tab, search])
  const [assets, reloadAssets] = useLoad<any[]>(() => call('assets.list'), [])
  const maySetRates = user?.role === 'admin' || user?.role === 'manager'

  const reloadAll = () => {
    reload()
    reloadAssets()
  }

  const documents = (r: any) => {
    const make = r.status === 'returned' ? leaseReturnReceipt : leaseAgreement
    return (
      <>
        <Button small variant="secondary" onClick={() => printA4(make(r, settings), settings).catch(fail)}>
          {t(r.status === 'returned' ? 'return_receipt' : 'agreement')}
        </Button>
        <Button small variant="ghost" onClick={() => savePdf(make(r, settings), r.lease_no).catch(fail)}>
          PDF
        </Button>
      </>
    )
  }

  return (
    <Page title={t('nav_leases')} actions={<Button onClick={() => setCreating(true)}>+ {t('new_lease')}</Button>}>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['ongoing', t('ls_ongoing')],
          ['overdue', t('ls_overdue')],
          ['returned', t('ls_returned')],
          ['all', t('all')],
          ['assets', t('equipment')],
        ]}
      />
      {tab === 'assets' ? (
        <>
          {maySetRates && (
            <div className="mb-3 flex justify-end">
              <Button onClick={() => setAsset({})}>+ {t('add_equipment')}</Button>
            </div>
          )}
          <Table
            rows={assets}
            onRowClick={maySetRates ? setAsset : undefined}
            columns={[
              { header: t('code'), cell: (a) => <span className="ltr">{a.code}</span> },
              { header: t('name'), cell: (a) => pick(a.name_en, a.name_ur) },
              { header: t('type'), cell: (a) => t(`type_${a.type}` as Key) },
              { header: t('total_qty'), end: true, cell: (a) => a.total_qty },
              { header: t('available'), end: true, cell: (a) => <Badge tone={a.available > 0 ? 'green' : 'red'}>{a.available}</Badge> },
              { header: t('daily_rate'), end: true, cell: (a) => <span className="ltr">{money(a.daily_rate)}</span> },
              { header: t('security_deposit'), end: true, cell: (a) => <span className="ltr">{money(a.security_deposit)}</span> },
              { header: t('late_fee_per_day'), end: true, cell: (a) => <span className="ltr">{money(a.late_fee_per_day)}</span> },
            ]}
          />
        </>
      ) : (
        <>
          <TextField className="mb-3 max-w-md" label={t('search')} value={search} onChange={setSearch} />
          <Table
            rows={rows}
            columns={[
              { header: t('lease_no'), cell: (r) => <span className="ltr">{r.lease_no}</span> },
              {
                header: t('customer'),
                cell: (r) => (
                  <>
                    <div>{pick(r.customer_en, r.customer_ur)}</div>
                    <div className="ltr text-xs text-slate-500">{r.customer_phone}</div>
                  </>
                ),
              },
              { header: t('equipment'), cell: (r) => `${pick(r.asset_en, r.asset_ur)} × ${r.quantity}` },
              { header: t('start_date'), cell: (r) => <span className="ltr">{r.start_date}</span> },
              { header: t('due_date'), cell: (r) => <span className="ltr">{r.due_date}</span> },
              {
                header: t('status'),
                cell: (r) =>
                  r.status === 'returned' ? (
                    <Badge tone="slate">{t('ls_returned')}</Badge>
                  ) : r.overdue ? (
                    <Badge tone="red">{t('ls_overdue')}</Badge>
                  ) : (
                    <Badge tone="green">{t('ls_ongoing')}</Badge>
                  ),
              },
              { header: t('security_deposit'), end: true, cell: (r) => <span className="ltr">{money(r.deposit)}</span> },
              {
                header: t('actions'),
                cell: (r) => (
                  <div className="flex flex-wrap gap-1">
                    {r.status === 'ongoing' && (
                      <Button small onClick={() => setReturning(r)}>
                        {t('return_equipment')}
                      </Button>
                    )}
                    {documents(r)}
                  </div>
                ),
              },
            ]}
          />
        </>
      )}
      {creating && (
        <NewLease
          assets={assets}
          onClose={() => setCreating(false)}
          onSaved={async (id) => {
            setCreating(false)
            reloadAll()
            try {
              await printA4(leaseAgreement(await call('leases.get', { id }), settings), settings)
            } catch (e) {
              fail(e)
            }
          }}
        />
      )}
      {returning && (
        <ReturnLease
          lease={returning}
          onClose={() => {
            setReturning(null)
            reloadAll()
          }}
        />
      )}
      {asset && (
        <AssetForm
          asset={asset}
          onClose={() => setAsset(null)}
          onSaved={() => {
            setAsset(null)
            reloadAssets()
          }}
        />
      )}
    </Page>
  )
}

function NewLease({ assets, onClose, onSaved }: { assets: any[]; onClose: () => void; onSaved: (id: number) => void }) {
  const { t, pick, money, toast } = useApp()
  const [assetId, setAsset] = useState(0)
  const [customer, setCustomer] = useState(0)
  const [quantity, setQuantity] = useState('1')
  const [start, setStart] = useState(isoDate())
  const [due, setDue] = useState(addDays(3))
  const [deposit, setDeposit] = useState('')
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, run] = useAction()
  const [customers, reloadCustomers] = useLoad<any[]>(() => call('customers.list'), [])
  const asset = assets.find((a) => a.id === assetId)

  // Suggest the standard deposit whenever the equipment or quantity changes.
  useEffect(() => {
    if (asset) setDeposit(String((asset.security_deposit * Math.max(1, num(quantity))) / 100))
  }, [asset, quantity])

  return (
    <Modal
      title={t('new_lease')}
      onClose={onClose}
      footer={
        <Button
          disabled={busy || !assetId || !customer}
          onClick={() =>
            run(async () => {
              const { id } = await call('leases.create', {
                asset_id: assetId,
                customer_id: customer,
                quantity: num(quantity),
                start_date: start,
                due_date: due,
                deposit: toPaisa(deposit),
                note,
              })
              toast(t('saved'))
              onSaved(id)
            })
          }
        >
          {t('save')}
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('customer')} className="sm:col-span-2">
          <div className="flex gap-2">
            <select className="input" value={customer} onChange={(e) => setCustomer(Number(e.target.value))}>
              <option value={0}>—</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {pick(c.name_en, c.name_ur)} {c.phone && `· ${c.phone}`}
                </option>
              ))}
            </select>
            <Button variant="secondary" title={t('add_customer')} onClick={() => setAdding(true)}>
              +
            </Button>
          </div>
        </Field>
        <Field label={t('equipment')}>
          <select className="input" value={assetId} onChange={(e) => setAsset(Number(e.target.value))}>
            <option value={0}>—</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id} disabled={a.available <= 0}>
                {pick(a.name_en, a.name_ur)} ({t('available')}: {a.available})
              </option>
            ))}
          </select>
        </Field>
        <TextField label={t('quantity')} type="number" value={quantity} onChange={setQuantity} />
        <TextField label={t('start_date')} type="date" value={start} onChange={setStart} />
        <TextField label={t('due_date')} type="date" value={due} onChange={setDue} />
        <TextField label={t('security_deposit')} type="number" value={deposit} onChange={setDeposit} />
        <TextField label={t('note')} value={note} onChange={setNote} />
      </div>
      {asset && (
        <p className="mt-3 text-sm text-slate-500">
          {t('daily_rate')}: <span className="ltr">{money(asset.daily_rate)}</span> · {t('late_fee_per_day')}:{' '}
          <span className="ltr">{money(asset.late_fee_per_day)}</span>
        </p>
      )}
      {adding && (
        <PartyForm
          kind="customers"
          party={{}}
          onClose={() => setAdding(false)}
          onSaved={async (id) => {
            setAdding(false)
            await reloadCustomers()
            setCustomer(id)
          }}
        />
      )}
    </Modal>
  )
}

function ReturnLease({ lease, onClose }: { lease: any; onClose: () => void }) {
  const { t, pick, money, settings, toast, fail, errorText } = useApp()
  const [date, setDate] = useState(isoDate())
  const [damage, setDamage] = useState('')
  const [collected, setCollected] = useState<string | null>(null) // null = full amount due
  const [condition, setCondition] = useState('')
  const [quote, setQuote] = useState<any>(null)
  const [error, setError] = useState('')
  const [closed, setClosed] = useState<any>(null)
  const [busy, run] = useAction()

  useEffect(() => {
    if (closed) return
    let current = true
    call('leases.quoteReturn', { id: lease.id, returned_date: date, damage_charge: toPaisa(damage) })
      .then((q) => current && (setQuote(q), setError('')))
      .catch((e) => current && (setQuote(null), setError(errorText(e))))
    return () => {
      current = false
    }
  }, [lease.id, date, damage, closed, errorText])

  const submit = () =>
    run(async () => {
      await call('leases.return', {
        id: lease.id,
        returned_date: date,
        damage_charge: toPaisa(damage),
        condition_note: condition,
        ...(collected === null ? {} : { amount_collected: toPaisa(collected) }),
      })
      toast(t('saved'))
      setClosed(await call('leases.get', { id: lease.id }))
    })

  const line = (key: Key, value: string | number) => (
    <div className="flex justify-between border-b border-slate-100 py-1 dark:border-slate-800">
      <span>{t(key)}</span>
      <b className="ltr">{value}</b>
    </div>
  )

  return (
    <Modal
      title={`${t('return_equipment')} — ${lease.lease_no} · ${pick(lease.customer_en, lease.customer_ur)}`}
      onClose={onClose}
      footer={
        closed ? (
          <>
            <Button onClick={() => printA4(leaseReturnReceipt(closed, settings), settings).catch(fail)}>{t('return_receipt')}</Button>
            <Button variant="secondary" onClick={onClose}>
              {t('close')}
            </Button>
          </>
        ) : (
          <Button disabled={busy || !quote} onClick={submit}>
            {t('return_equipment')}
          </Button>
        )
      }
    >
      {!closed && (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <TextField label={t('returned_date')} type="date" value={date} onChange={setDate} />
          <TextField label={t('damage_charge')} type="number" value={damage} onChange={setDamage} />
          <TextField className="sm:col-span-2" label={t('condition_note')} value={condition} onChange={setCondition} />
        </div>
      )}
      {error && <p className="text-red-600">{error}</p>}
      {quote && (
        <div>
          {line('days_charged', quote.days_charged)}
          {line('late_days', quote.late_days)}
          {line('rent', money(quote.rent))}
          {line('late_fee', money(quote.late_fee))}
          {line('damage_charge', money(quote.damage_charge))}
          {line('total_charges', money(quote.total_charges))}
          {line('security_deposit', money(quote.deposit))}
          {line('deposit_refund', money(quote.deposit_refunded))}
          {line('amount_due', money(quote.amount_due))}
        </div>
      )}
      {!closed && quote?.amount_due > 0 && (
        <TextField
          className="mt-3"
          label={`${t('amount_collected')} — ${t('moved_to_khata')}: ${money(quote.amount_due - (collected === null ? quote.amount_due : toPaisa(collected)))}`}
          type="number"
          value={collected ?? fromPaisa(quote.amount_due)}
          onChange={setCollected}
        />
      )}
    </Modal>
  )
}

function AssetForm({ asset, onClose, onSaved }: { asset: any; onClose: () => void; onSaved: () => void }) {
  const { t, toast } = useApp()
  const [f, setF] = useState({
    code: asset.code ?? '',
    name_en: asset.name_en ?? '',
    name_ur: asset.name_ur ?? '',
    type: asset.type ?? 'sprayer',
    total_qty: String(asset.total_qty ?? 1),
    daily_rate: fromPaisa(asset.daily_rate),
    security_deposit: fromPaisa(asset.security_deposit),
    late_fee_per_day: fromPaisa(asset.late_fee_per_day),
  })
  const [busy, run] = useAction()
  const set = (key: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [key]: v }))
  return (
    <Modal
      title={t(asset.id ? 'edit' : 'add_equipment')}
      onClose={onClose}
      footer={
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await call('assets.save', {
                ...f,
                id: asset.id ?? 0,
                total_qty: num(f.total_qty),
                daily_rate: toPaisa(f.daily_rate),
                security_deposit: toPaisa(f.security_deposit),
                late_fee_per_day: toPaisa(f.late_fee_per_day),
              })
              toast(t('saved'))
              onSaved()
            })
          }
        >
          {t('save')}
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t('code')} value={f.code} onChange={set('code')} autoFocus />
        <Field label={t('type')}>
          <select className="input" value={f.type} onChange={(e) => set('type')(e.target.value)}>
            {TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`type_${x}` as Key)}
              </option>
            ))}
          </select>
        </Field>
        <TextField label={t('name_en')} value={f.name_en} onChange={set('name_en')} />
        <TextField label={t('name_ur')} value={f.name_ur} onChange={set('name_ur')} dir="rtl" />
        <TextField label={t('total_qty')} type="number" value={f.total_qty} onChange={set('total_qty')} />
        <TextField label={t('daily_rate')} type="number" value={f.daily_rate} onChange={set('daily_rate')} />
        <TextField label={t('security_deposit')} type="number" value={f.security_deposit} onChange={set('security_deposit')} />
        <TextField label={t('late_fee_per_day')} type="number" value={f.late_fee_per_day} onChange={set('late_fee_per_day')} />
      </div>
    </Modal>
  )
}
