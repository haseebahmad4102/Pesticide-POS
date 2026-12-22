// Customers (Khata) and suppliers share the same screens: list, edit, ledger and payment.
import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { fromPaisa, rupees, toPaisa } from '../lib/format'
import { Badge, Button, Modal, Page, Table, TextField, useAction, useLoad } from '../components/ui'
import { printA4, savePdf } from '../print/print'
import { report, type ReportColumn } from '../print/documents'
import type { Key } from '../i18n/strings'

type Kind = 'customers' | 'suppliers'

export function PartyList({ kind }: { kind: Kind }) {
  const { t, pick, money, toast, confirm, can } = useApp()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [ledger, setLedger] = useState<any>(null)
  const [rows, reload] = useLoad<any[]>(() => call(`${kind}.list`, { search }), [], [search])
  const [, run] = useAction()
  const isCustomer = kind === 'customers'

  const remove = async (r: any) => {
    if (!(await confirm(t('confirm_delete', pick(r.name_en, r.name_ur))))) return
    run(async () => {
      await call(`${kind}.delete`, { id: r.id })
      toast(t('deleted'))
      await reload()
    })
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <TextField className="min-w-72" label={t('search')} value={search} onChange={setSearch} />
        <Button onClick={() => setEditing({})}>+ {t(isCustomer ? 'add_customer' : 'add_supplier')}</Button>
      </div>
      <Table
        rows={rows}
        columns={[
          { header: t('name'), cell: (r) => <span className="font-medium">{pick(r.name_en, r.name_ur)}</span> },
          { header: t('phone'), cell: (r) => <span className="ltr">{r.phone}</span> },
          { header: t('address'), cell: (r) => r.address },
          {
            header: t(isCustomer ? 'balance' : 'we_owe'),
            end: true,
            cell: (r) => (r.balance ? <Badge tone={r.balance > 0 ? 'amber' : 'green'}>{money(r.balance)}</Badge> : '—'),
          },
          {
            header: t('actions'),
            cell: (r) => (
              <div className="flex gap-1">
                <Button small onClick={() => setLedger(r)}>
                  {t('ledger')}
                </Button>
                <Button small variant="secondary" onClick={() => setEditing(r)}>
                  {t('edit')}
                </Button>
                {(isCustomer ? can('customers') : can('suppliers')) && (
                  <Button small variant="danger" onClick={() => remove(r)}>
                    {t('delete')}
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
      {editing && (
        <PartyForm
          kind={kind}
          party={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}
      {ledger && <Ledger kind={kind} party={ledger} onClose={() => setLedger(null)} onChanged={reload} />}
    </>
  )
}

export function PartyForm({ kind, party, onClose, onSaved }: { kind: Kind; party: any; onClose: () => void; onSaved: (id: number) => void }) {
  const { t, toast, user } = useApp()
  const isCustomer = kind === 'customers'
  const maySetLimit = user?.role === 'admin' || user?.role === 'manager'
  const [f, setF] = useState({
    name_en: party.name_en ?? '',
    name_ur: party.name_ur ?? '',
    phone: party.phone ?? '',
    cnic: party.cnic ?? '',
    address: party.address ?? '',
    ntn: party.ntn ?? '',
    credit_limit: fromPaisa(party.credit_limit),
    opening_balance: '',
  })
  const [busy, run] = useAction()
  const set = (key: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [key]: v }))

  return (
    <Modal
      title={t(party.id ? (isCustomer ? 'edit_customer' : 'edit') : isCustomer ? 'add_customer' : 'add_supplier')}
      onClose={onClose}
      footer={
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const { id } = await call(`${kind}.save`, {
                ...f,
                id: party.id ?? 0,
                credit_limit: toPaisa(f.credit_limit),
                opening_balance: toPaisa(f.opening_balance),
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
        <TextField label={t('name_en')} value={f.name_en} onChange={set('name_en')} autoFocus />
        <TextField label={t('name_ur')} value={f.name_ur} onChange={set('name_ur')} dir="rtl" />
        <TextField label={t('phone')} value={f.phone} onChange={set('phone')} />
        {isCustomer ? (
          <>
            <TextField label={t('cnic')} value={f.cnic} onChange={set('cnic')} />
            <TextField label={t('credit_limit')} type="number" value={f.credit_limit} onChange={set('credit_limit')} disabled={!maySetLimit} />
          </>
        ) : (
          <TextField label={t('ntn')} value={f.ntn} onChange={set('ntn')} />
        )}
        {!party.id && (!isCustomer || maySetLimit) && (
          <TextField label={t('opening_balance')} type="number" value={f.opening_balance} onChange={set('opening_balance')} />
        )}
        <TextField className="sm:col-span-2" label={t('address')} value={f.address} onChange={set('address')} />
      </div>
    </Modal>
  )
}

function Ledger({ kind, party, onClose, onChanged }: { kind: Kind; party: any; onClose: () => void; onChanged: () => void }) {
  const { t, pick, money, settings, toast, fail } = useApp()
  const isCustomer = kind === 'customers'
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, run] = useAction()
  const [data, reload] = useLoad<any>(() => call(`${kind}.ledger`, { id: party.id }), { entries: [], balance: 0 })

  let running = 0
  const entries = data.entries.map((e: any) => ({ ...e, running: (running += e.amount) }))
  const ref = (e: any) => e.invoice_no || e.credit_note_no || e.lease_no || e.purchase_no || ''

  const statement = () => {
    const columns: ReportColumn[] = [
      { key: 'date', value: (e) => e.created_at },
      { key: 'type', value: (e, l) => ledgerText(e.type, l) },
      { key: 'details', value: (e) => [ref(e), e.note].filter(Boolean).join(' — ') },
      { key: 'amount', numeric: true, value: (e) => rupees(e.amount) },
      { key: 'balance', numeric: true, value: (e) => rupees(e.running) },
    ]
    const name = [party.name_en, party.name_ur].filter(Boolean).join(' / ')
    return report(settings, ['statement'], name.replace(/[<>&]/g, ''), columns, entries, [['balance', money(data.balance)]])
  }

  return (
    <Modal wide title={`${t('ledger')} — ${pick(party.name_en, party.name_ur)}`} onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="me-auto text-xl">
          {t(isCustomer ? 'balance' : 'we_owe')}: <b className="ltr">{money(data.balance)}</b>
        </div>
        {data.balance > 0 && (
          <>
            <TextField label={t('amount')} type="number" value={amount} onChange={setAmount} />
            <TextField label={t('note')} value={note} onChange={setNote} />
            <Button
              disabled={busy || toPaisa(amount) <= 0}
              onClick={() =>
                run(async () => {
                  await call(isCustomer ? 'customers.receivePayment' : 'suppliers.pay', {
                    [isCustomer ? 'customer_id' : 'supplier_id']: party.id,
                    amount: toPaisa(amount),
                    note,
                  })
                  toast(t('saved'))
                  setAmount('')
                  setNote('')
                  await reload()
                  onChanged()
                })
              }
            >
              {t(isCustomer ? 'receive_payment' : 'pay_supplier')}
            </Button>
          </>
        )}
        <Button variant="secondary" onClick={() => printA4(statement(), settings).catch(fail)}>
          {t('print')}
        </Button>
        <Button variant="secondary" onClick={() => savePdf(statement(), `statement-${party.id}`).catch(fail)}>
          {t('save_pdf')}
        </Button>
      </div>
      <Table
        rows={entries}
        columns={[
          { header: t('date'), cell: (e: any) => <span className="ltr">{e.created_at}</span> },
          { header: t('type'), cell: (e: any) => t(`lg_${e.type}` as Key) },
          { header: t('details'), cell: (e: any) => [ref(e), e.note].filter(Boolean).join(' — ') },
          { header: t('amount'), end: true, cell: (e: any) => <span className="ltr">{rupees(e.amount)}</span> },
          { header: t('balance'), end: true, cell: (e: any) => <span className="ltr">{rupees(e.running)}</span> },
        ]}
      />
    </Modal>
  )
}

const ledgerText = (type: string, lang: 'en' | 'ur' | 'both') => {
  const words: Record<string, [string, string]> = {
    opening: ['Opening', 'پچھلا بقایا'],
    sale: ['Credit sale', 'ادھار فروخت'],
    payment: ['Payment', 'ادائیگی'],
    return: ['Return', 'واپسی'],
    lease: ['Lease', 'کرایہ'],
    purchase: ['Purchase', 'خریداری'],
  }
  const [en, ur] = words[type] ?? [type, type]
  return lang === 'en' ? en : lang === 'ur' ? ur : `${en} / ${ur}`
}

export function Customers() {
  const { t } = useApp()
  return (
    <Page title={t('nav_customers')}>
      <PartyList kind="customers" />
    </Page>
  )
}
