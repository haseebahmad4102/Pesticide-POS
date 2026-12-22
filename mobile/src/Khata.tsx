import { useEffect, useState, type FormEvent } from 'react'
import { addAction, select, type Action, type Customer, type LedgerRow } from './cloud'
import { pick, useApp, useMoney } from './context'
import { toPaisa } from '../../src/lib/format'
import type { Key } from './strings'
import { strings } from './strings'

// A customer already on the shop computer, or one added on the phone that is still waiting.
type Selected = { id: number } | { action: string }

const pendingPayments = (actions: Action[], who: Selected) =>
  actions
    .filter(
      (a) =>
        a.status === 'pending' &&
        a.type === 'payment' &&
        ('id' in who ? a.payload.customer_id === who.id : a.payload.customer_action === who.action),
    )
    .reduce((sum, a) => sum + (a.payload.amount ?? 0), 0)

const reason = (error: string): Key => (error in strings ? (error as Key) : 'other_error')

export function Khata({ version }: { version: number }) {
  const { t, lang, data } = useApp()
  const money = useMoney()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Selected | null>(null)
  const [adding, setAdding] = useState(false)
  const [shown, setShown] = useState(50)

  if (adding) return <NewCustomer onClose={() => setAdding(false)} />
  if (selected) return <Detail who={selected} version={version} onClose={() => setSelected(null)} />

  const q = search.trim().toLowerCase()
  const matches = (...values: (string | undefined)[]) => !q || values.some((v) => v?.toLowerCase().includes(q))
  const customers = data.customers
    .filter((c) => c.active && matches(c.name_en, c.name_ur, c.phone))
    .sort((a, b) => b.balance - a.balance)
  const waiting = data.actions.filter(
    (a) => a.status === 'pending' && a.type === 'new_customer' && matches(a.payload.name_en, a.payload.name_ur, a.payload.phone),
  )
  const refused = data.actions.filter(
    (a) => a.status === 'rejected' && Date.now() - new Date(a.created_at).getTime() < 7 * 86_400_000,
  )
  const due = data.customers.reduce((sum, c) => sum + Math.max(0, c.balance), 0)
  const nameOf = (a: Action) => {
    if (a.type === 'new_customer') return pick(lang, a.payload.name_en, a.payload.name_ur)
    const c = data.customers.find((x) => x.id === a.payload.customer_id)
    return c ? pick(lang, c.name_en, c.name_ur) : ''
  }

  return (
    <>
      <div className="card mb-3 p-4">
        <p className="text-sm text-slate-500">{t('total_due')}</p>
        <p className="ltr text-3xl font-bold">{money(due)}</p>
      </div>
      {refused.map((a) => (
        <p key={a.id} className="card mb-2 border-red-400 p-3 text-sm text-red-600">
          {t('rejected')}: {a.type === 'payment' ? t('payment') : t('new_customer')} {nameOf(a)}{' '}
          {a.payload.amount ? <span className="ltr">{money(a.payload.amount)}</span> : null} — {t(reason(a.error))}
        </p>
      ))}
      <button className="btn mb-3 w-full" onClick={() => setAdding(true)}>
        + {t('add_customer')}
      </button>
      <input className="input mb-3" type="search" dir="auto" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      {waiting.map((a) => (
        <button key={a.id} className="card mb-2 flex w-full justify-between gap-3 border-amber-400 p-3 text-start" onClick={() => setSelected({ action: a.id })}>
          <span className="font-medium">{nameOf(a)}</span>
          <span className="text-sm text-amber-700 dark:text-amber-400">{t('waiting')}</span>
        </button>
      ))}
      {customers.slice(0, shown).map((c) => (
        <button key={c.id} className="card mb-2 flex w-full items-center justify-between gap-3 p-3 text-start" onClick={() => setSelected({ id: c.id })}>
          <span className="min-w-0">
            <span className="block truncate font-medium">{pick(lang, c.name_en, c.name_ur)}</span>
            <span className="ltr text-sm text-slate-500">{c.phone}</span>
          </span>
          <span className={`ltr shrink-0 font-semibold ${c.balance > 0 ? 'text-red-600' : 'text-slate-500'}`}>{money(c.balance)}</span>
        </button>
      ))}
      {customers.length > shown && (
        <button className="btn-plain w-full" onClick={() => setShown(shown + 100)}>
          + {customers.length - shown}
        </button>
      )}
    </>
  )
}

// Sends one action. The same id is reused on retry, so it can never be recorded twice.
function useSend() {
  const { data, reload, errorText } = useApp()
  const [id, setId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (type: Action['type'], payload: object) => {
    setBusy(true)
    setError('')
    try {
      await addAction(id, data.shop!.db_id, type, payload)
      await reload()
      setId(crypto.randomUUID())
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, send }
}

function NewCustomer({ onClose }: { onClose: () => void }) {
  const { t } = useApp()
  const [f, setF] = useState({ name_en: '', name_ur: '', phone: '', address: '' })
  const { busy, error, setError, send } = useSend()
  const field = (name: keyof typeof f, dir = 'auto', type = 'text') => (
    <label className="block">
      <span className="mb-1 block text-sm text-slate-500">{t(name)}</span>
      <input className="input" dir={dir} type={type} maxLength={name === 'phone' ? 40 : 150} value={f[name]} onChange={(e) => setF({ ...f, [name]: e.target.value })} />
    </label>
  )
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!f.name_en.trim() && !f.name_ur.trim()) return setError(t('name_needed'))
    if (await send('new_customer', f)) onClose()
  }
  return (
    <form className="card flex flex-col gap-3 p-4" onSubmit={submit}>
      <h2 className="text-lg font-semibold">{t('add_customer')}</h2>
      {field('name_en', 'ltr')}
      {field('name_ur', 'rtl')}
      {field('phone', 'ltr', 'tel')}
      {field('address')}
      {error && <p className="text-red-600">{error}</p>}
      <button className="btn" disabled={busy}>
        {t('save')}
      </button>
      <button type="button" className="btn-plain" onClick={onClose}>
        {t('cancel')}
      </button>
    </form>
  )
}

function Detail({ who, version, onClose }: { who: Selected; version: number; onClose: () => void }) {
  const { t, lang, data } = useApp()
  const money = useMoney()
  const [ledger, setLedger] = useState<LedgerRow[]>([])
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [asking, setAsking] = useState(false)
  const { busy, error, setError, send } = useSend()

  const customer: Customer | undefined = 'id' in who ? data.customers.find((c) => c.id === who.id) : undefined
  const added = 'action' in who ? data.actions.find((a) => a.id === who.action) : undefined

  useEffect(() => {
    if (!('id' in who)) return
    select<LedgerRow>('pos_ledger', `select=*&customer_id=eq.${who.id}&order=id.desc&limit=200`)
      .then(setLedger)
      .catch(() => {})
  }, [who, version])

  const balance = customer?.balance ?? 0
  const waiting = pendingPayments(data.actions, who)
  const paisa = toPaisa(amount)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (paisa <= 0 || paisa > balance - waiting) return setError(t('bad_amount'))
    setAsking(true)
  }
  const record = async () => {
    if (await send('payment', { ...('id' in who ? { customer_id: who.id } : { customer_action: who.action }), amount: paisa, note })) {
      setAmount('')
      setNote('')
    }
    setAsking(false)
  }

  return (
    <>
      <button className="btn-plain mb-3" onClick={onClose}>
        {t('back')}
      </button>
      <div className="card mb-3 p-4">
        <h2 className="text-lg font-semibold">
          {customer ? pick(lang, customer.name_en, customer.name_ur) : pick(lang, added?.payload.name_en, added?.payload.name_ur)}
        </h2>
        <a className="ltr text-emerald-700 underline dark:text-emerald-400" href={`tel:${customer?.phone ?? added?.payload.phone ?? ''}`}>
          {customer?.phone ?? added?.payload.phone}
        </a>
        {customer ? (
          <>
            <p className="mt-2 text-sm text-slate-500">{t('balance')}</p>
            <p className="ltr text-3xl font-bold">{money(balance)}</p>
            {waiting > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{t('waiting_amount', money(waiting))}</p>}
          </>
        ) : (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{t('waiting')}</p>
        )}
      </div>

      {balance - waiting > 0 && (
        <form className="card mb-3 flex flex-col gap-3 p-4" onSubmit={submit}>
          <h3 className="font-semibold">{t('receive')}</h3>
          <input className="input ltr" inputMode="decimal" placeholder={t('amount')} value={amount} disabled={asking} onChange={(e) => setAmount(e.target.value)} />
          <input className="input" dir="auto" maxLength={150} placeholder={t('note')} value={note} disabled={asking} onChange={(e) => setNote(e.target.value)} />
          {error && <p className="text-red-600">{error}</p>}
          {asking ? (
            <>
              <p className="font-medium">{t('confirm_payment', money(paisa))}</p>
              <button type="button" className="btn" disabled={busy} onClick={record}>
                {t('save')}
              </button>
              <button type="button" className="btn-plain" disabled={busy} onClick={() => setAsking(false)}>
                {t('cancel')}
              </button>
            </>
          ) : (
            <button className="btn">{t('receive')}</button>
          )}
        </form>
      )}

      {ledger.length > 0 && (
        <div className="card p-4">
          <h3 className="mb-2 font-semibold">{t('history')}</h3>
          {ledger.map((row) => (
            <div key={row.id} className="flex justify-between gap-3 border-t border-slate-200 py-2 text-sm dark:border-slate-800">
              <span>
                {t(reason(row.type))} <span className="ltr text-slate-500">{row.ref}</span>
                <span className="block text-slate-500">
                  <span className="ltr">{row.created_at.slice(0, 16)}</span> {row.note}
                </span>
              </span>
              <span className={`ltr shrink-0 font-medium ${row.amount > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{money(row.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
