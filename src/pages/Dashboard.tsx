import { useApp } from '../context'
import { call } from '../lib/api'
import { qty } from '../lib/format'
import { Button, Page, useAction, useLoad } from '../components/ui'

function Stat({ title, value, tone = '', onClick }: { title: string; value: string | number; tone?: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="card p-4 text-start enabled:hover:border-emerald-500">
      <div className="text-sm text-slate-500">{title}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>
        <span className="ltr">{value}</span>
      </div>
    </button>
  )
}

export function Dashboard({ go }: { go: (page: string) => void }) {
  const { t, money, pick, can, toast } = useApp()
  const [data, reload] = useLoad<any>(() => call('dashboard.get'), null)
  const [alerts, reloadAlerts] = useLoad<any>(() => call('alerts.get'), null)
  const [busy, run] = useAction()
  if (!data || !alerts) return <Page title={t('nav_dashboard')}>{t('loading')}</Page>

  const max = Math.max(1, ...(data.last_days ?? []).map((d: any) => d.total))

  return (
    <Page title={t('nav_dashboard')}>
      {data.products === 0 && can('settings') && (
        <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
          <span>{t('welcome_empty')}</span>
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await call('system.loadSampleData')
                toast(t('sample_loaded'))
                await Promise.all([reload(), reloadAlerts()])
              })
            }
          >
            {t('load_sample')}
          </Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data.today && (
          <>
            <Stat title={t('today_sales')} value={money(data.today.sales)} tone="text-emerald-600" />
            <Stat title={t('invoices_today')} value={data.today.invoices} />
            <Stat title={t('returns_today')} value={money(data.today.returns)} />
            <Stat title={t('khata_outstanding')} value={money(data.khata_outstanding)} tone="text-amber-600" />
          </>
        )}
        <Stat title={t('low_stock')} value={alerts.low_stock.length} tone="text-amber-600" onClick={() => go('inventory')} />
        <Stat title={t('expired')} value={alerts.expired.length} tone="text-red-600" onClick={() => go('inventory')} />
        <Stat title={t('expiring_soon')} value={alerts.expiring.length} tone="text-amber-600" onClick={() => go('inventory')} />
        <Stat
          title={t('overdue_leases')}
          value={`${alerts.overdue_leases.length} / ${data.leases_ongoing}`}
          tone={alerts.overdue_leases.length ? 'text-red-600' : ''}
          onClick={can('leases') ? () => go('leases') : undefined}
        />
      </div>

      {data.last_days && (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="card p-4 lg:col-span-2">
            <h2 className="mb-3 font-semibold">{t('sales_14_days')}</h2>
            <div className="ltr flex h-44 items-end gap-1.5">
              {data.last_days.map((d: any) => (
                <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end" title={`${d.day}: ${money(d.total)}`}>
                  <div className="w-full rounded-t bg-emerald-500" style={{ height: `${Math.max(1, (d.total / max) * 85)}%` }} />
                  <span className="mt-1 text-[10px] text-slate-500">{d.day.slice(8)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="card p-4">
            <h2 className="mb-3 font-semibold">{t('top_products')}</h2>
            {data.top_products.length === 0 && <p className="text-slate-500">{t('no_data')}</p>}
            {data.top_products.map((p: any) => (
              <div key={p.name_en} className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0 dark:border-slate-800">
                <span>{pick(p.name_en, p.name_ur)}</span>
                <span className="ltr whitespace-nowrap font-medium">
                  {qty(p.quantity)} · {money(p.total)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Page>
  )
}
