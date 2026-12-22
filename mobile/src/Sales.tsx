import { useEffect, useState } from 'react'
import { selectAll, type Sale } from './cloud'
import { pick, useApp, useMoney } from './context'
import { addDays, qty } from '../../src/lib/format'

const periods = [
  { key: 'today', from: 0, to: 0 },
  { key: 'yesterday', from: -1, to: -1 },
  { key: 'days7', from: -6, to: 0 },
  { key: 'days30', from: -29, to: 0 },
] as const
const modes = ['cash', 'upi', 'card', 'credit'] as const

export function Sales({ version }: { version: number }) {
  const { t, lang, errorText } = useApp()
  const money = useMoney()
  const [period, setPeriod] = useState<(typeof periods)[number]>(periods[0])
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [open, setOpen] = useState(0)
  const [shown, setShown] = useState(50)

  useEffect(() => setSales(null), [period])
  useEffect(() => {
    let current = true
    // Timestamps are shop local time text, so plain text comparison selects whole days.
    selectAll<Sale>('pos_sales', `select=*&created_at=gte.${addDays(period.from)}&created_at=lt.${addDays(period.to + 1)}&order=id.desc`)
      .then((rows) => current && (setSales(rows), setError(null)))
      .catch((e) => current && setError(e))
    return () => void (current = false)
  }, [period, version])

  const list = sales ?? []
  const total = list.reduce((sum, s) => sum + s.total, 0)
  const returned = list.reduce((sum, s) => sum + s.returned, 0)

  return (
    <>
      <div className="mb-3 grid grid-cols-4 gap-2">
        {periods.map((p) => (
          <button key={p.key} className={p === period ? 'btn !min-h-10 !px-1' : 'btn-plain'} onClick={() => setPeriod(p)}>
            {t(p.key)}
          </button>
        ))}
      </div>
      {!!error && <p className="mb-3 text-red-600">{errorText(error)}</p>}
      {sales && (
        <div className="card mb-3 p-4">
          <p className="text-sm text-slate-500">{t('net_sales')}</p>
          <p className="ltr text-3xl font-bold">{money(total - returned)}</p>
          <p className="mt-1 text-sm text-slate-500">
            {t('invoices')}: {list.length}
            {returned > 0 && (
              <>
                {' · '}
                {t('returned')}: <span className="ltr">{money(returned)}</span>
              </>
            )}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            {modes.map((m) => (
              <div key={m}>
                <p className="text-sm text-slate-500">{t(m)}</p>
                <p className="ltr font-semibold">{money(list.filter((s) => s.payment_mode === m).reduce((sum, s) => sum + s.total, 0))}</p>
              </div>
            ))}
          </div>
        </div>
      )}
      {sales && !list.length && <p className="p-4 text-center text-slate-500">{t('no_sales')}</p>}
      {list.slice(0, shown).map((s) => (
        <div key={s.id} className="card mb-2">
          <button className="flex w-full items-center justify-between gap-3 p-3 text-start" onClick={() => setOpen(open === s.id ? 0 : s.id)}>
            <span className="min-w-0">
              <span className="block truncate font-medium">{s.customer_name || t('walk_in')}</span>
              <span className="block text-sm text-slate-500">
                <span className="ltr">{s.invoice_no}</span> · <span className="ltr">{s.created_at.slice(5, 16)}</span> ·{' '}
                {t(s.payment_mode as (typeof modes)[number])}
              </span>
            </span>
            <span className="ltr shrink-0 font-semibold">{money(s.total)}</span>
          </button>
          {open === s.id && (
            <ul className="border-t border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              {s.items.map((item, i) => (
                <li key={i} className="flex justify-between gap-3 py-1">
                  <span>
                    {pick(lang, item.name_en, item.name_ur)} <span className="ltr text-slate-500">× {qty(item.quantity)}</span>
                  </span>
                  <span className="ltr">{money(item.total)}</span>
                </li>
              ))}
              {s.returned > 0 && (
                <li className="flex justify-between py-1 text-amber-700 dark:text-amber-400">
                  <span>{t('returned')}</span>
                  <span className="ltr">{money(s.returned)}</span>
                </li>
              )}
            </ul>
          )}
        </div>
      ))}
      {list.length > shown && (
        <button className="btn-plain w-full" onClick={() => setShown(shown + 100)}>
          + {list.length - shown}
        </button>
      )}
    </>
  )
}
