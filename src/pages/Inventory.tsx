import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { num, qty } from '../lib/format'
import { Badge, Button, Modal, Page, Table, Tabs, TextField, useAction, useLoad, type Column } from '../components/ui'
import type { Key } from '../i18n/strings'

export function Inventory() {
  const { t, pick, can } = useApp()
  const [tab, setTab] = useState<'alerts' | 'batches' | 'movements'>('alerts')
  const [search, setSearch] = useState('')
  const [adjusting, setAdjusting] = useState<any>(null)
  const [alerts, reloadAlerts] = useLoad<any>(() => call('alerts.get'), { low_stock: [], expired: [], expiring: [] })
  const [batches, reloadBatches] = useLoad<any[]>(() => call('inventory.batches', { search }), [], [search])
  const [movements, reloadMovements] = useLoad<any[]>(() => call('inventory.movements'), [])

  const name: Column<any> = { header: t('product'), cell: (r) => pick(r.name_en, r.name_ur) }
  const batchColumns: Column<any>[] = [
    name,
    { header: t('batch_no'), cell: (r) => <span className="ltr">{r.batch_no}</span> },
    { header: t('expiry_date'), cell: (r) => <span className="ltr">{r.expiry_date || '—'}</span> },
    {
      header: t('days_left'),
      end: true,
      cell: (r) =>
        r.days_left === null ? '—' : <Badge tone={r.days_left < 0 ? 'red' : r.days_left <= 90 ? 'amber' : 'green'}>{r.days_left}</Badge>,
    },
    { header: t('quantity'), end: true, cell: (r) => `${qty(r.quantity)} ${r.unit}` },
  ]

  const section = (title: string, tone: 'red' | 'amber', rows: any[], columns: Column<any>[]) => (
    <section className="mb-5">
      <h2 className="mb-2 flex items-center gap-2 font-semibold">
        {title} <Badge tone={rows.length ? tone : 'slate'}>{rows.length}</Badge>
      </h2>
      <Table rows={rows} columns={columns} />
    </section>
  )

  return (
    <Page title={t('nav_inventory')}>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['alerts', t('tab_alerts')],
          ['batches', t('tab_batches')],
          ['movements', t('tab_movements')],
        ]}
      />
      {tab === 'alerts' && (
        <>
          {section(t('low_stock'), 'amber', alerts.low_stock, [
            name,
            { header: t('stock'), end: true, cell: (r) => `${qty(r.stock)} ${r.unit}` },
            { header: t('reorder_level'), end: true, cell: (r) => qty(r.reorder_level) },
          ])}
          {section(t('expired'), 'red', alerts.expired, batchColumns)}
          {section(t('expiring_soon'), 'amber', alerts.expiring, batchColumns)}
        </>
      )}
      {tab === 'batches' && (
        <>
          <TextField className="mb-3 max-w-md" label={t('search')} value={search} onChange={setSearch} />
          <Table
            rows={batches}
            columns={[
              ...batchColumns,
              { header: t('mfg_date'), cell: (r) => <span className="ltr">{r.mfg_date || '—'}</span> },
              ...(can('inventory.adjust')
                ? [
                    {
                      header: t('actions'),
                      cell: (r: any) => (
                        <Button small variant="secondary" onClick={() => setAdjusting(r)}>
                          {t('adjust')}
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </>
      )}
      {tab === 'movements' && (
        <Table
          rows={movements}
          columns={[
            { header: t('date'), cell: (r) => <span className="ltr">{r.created_at}</span> },
            name,
            { header: t('batch_no'), cell: (r) => <span className="ltr">{r.batch_no}</span> },
            { header: t('type'), cell: (r) => t(`mv_${r.type}` as Key) },
            {
              header: t('quantity'),
              end: true,
              cell: (r) => (
                <span className={`ltr ${r.quantity < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                  {r.quantity > 0 ? '+' : ''}
                  {qty(r.quantity)}
                </span>
              ),
            },
            { header: t('reason'), cell: (r) => r.reason },
            { header: t('user'), cell: (r) => r.username },
          ]}
        />
      )}
      {adjusting && (
        <AdjustDialog
          batch={adjusting}
          onClose={() => setAdjusting(null)}
          onSaved={() => {
            setAdjusting(null)
            reloadAlerts()
            reloadBatches()
            reloadMovements()
          }}
        />
      )}
    </Page>
  )
}

function AdjustDialog({ batch, onClose, onSaved }: { batch: any; onClose: () => void; onSaved: () => void }) {
  const { t, pick, toast } = useApp()
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('')
  const [busy, run] = useAction()
  return (
    <Modal
      title={`${t('adjust')} — ${pick(batch.name_en, batch.name_ur)} (${batch.batch_no})`}
      onClose={onClose}
      footer={
        <Button
          disabled={busy || !num(delta) || !reason.trim()}
          onClick={() =>
            run(async () => {
              await call('inventory.adjust', { batch_id: batch.id, quantity: num(delta), reason })
              toast(t('saved'))
              onSaved()
            })
          }
        >
          {t('save')}
        </Button>
      }
    >
      <p className="mb-3">
        {t('stock')}: <b className="ltr">{qty(batch.quantity)}</b>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm">{t('adjust_qty')}</span>
          <input className="input" type="number" step="any" dir="ltr" autoFocus value={delta} onChange={(e) => setDelta(e.target.value)} />
        </label>
        <TextField label={t('reason')} value={reason} onChange={setReason} />
      </div>
    </Modal>
  )
}
