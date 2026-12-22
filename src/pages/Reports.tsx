// Sales, profit, stock, expiry, GST and Khata reports with print, PDF and CSV export.
import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { downloadCsv, isoDate, qty, rupees } from '../lib/format'
import { Button, Page, Table, Tabs, TextField, useLoad } from '../components/ui'
import { printA4, savePdf } from '../print/print'
import { report, type DocLang, type ReportColumn } from '../print/documents'
import { translate, type Key } from '../i18n/strings'

type Kind = 'sales' | 'profit' | 'stock' | 'expiry' | 'gst' | 'khata'

const text = (lang: DocLang, key: Key) =>
  lang === 'both' ? `${translate('en', key)} / ${translate('ur', key)}` : translate(lang, key)

const productName = (r: any, l: DocLang) =>
  l === 'en' ? r.name_en || r.name_ur : l === 'ur' ? r.name_ur || r.name_en : [r.name_en, r.name_ur].filter(Boolean).join(' / ')

const m = (key: Key, field: string): ReportColumn => ({ key, numeric: true, value: (r) => rupees(r[field]) })
const s = (key: Key, field: string): ReportColumn => ({ key, value: (r) => String(r[field] ?? '') })
const product: ReportColumn = { key: 'product', value: productName }

interface View {
  columns: ReportColumn[]
  rows: any[]
  summary: [Key, string][]
}

function view(kind: Kind, data: any): View {
  const t = data.totals ?? {}
  switch (kind) {
    case 'sales':
      return {
        columns: [
          s('date', 'date'),
          s('invoice_no', 'invoice_no'),
          { key: 'customer', value: (r, l) => r.customer_name || text(l, 'walk_in') },
          { key: 'payment_mode', value: (r, l) => text(l, `pay_${r.payment_mode}` as Key) },
          m('discount', 'discount'),
          m('taxable', 'taxable'),
          m('tax', 'tax_total'),
          m('total', 'total'),
        ],
        rows: data.rows,
        summary: [
          ['invoices', String(t.invoices ?? 0)],
          ['discount', rupees(t.discount)],
          ['tax', rupees(t.tax)],
          ['total', rupees(t.sales)],
          ['returns', rupees(t.returns)],
          ...(data.by_mode ?? []).map((x: any) => [`pay_${x.payment_mode}` as Key, rupees(x.total)] as [Key, string]),
        ],
      }
    case 'profit':
      return {
        columns: [product, { key: 'quantity', numeric: true, value: (r) => qty(r.quantity) }, m('revenue', 'revenue'), m('cost', 'cost'), m('profit', 'profit')],
        rows: data.rows,
        summary: [
          ['revenue', rupees(t.revenue)],
          ['cost', rupees(t.cost)],
          ['profit', rupees(t.profit)],
          ['lease_income', rupees(t.lease_income)],
        ],
      }
    case 'stock':
      return {
        columns: [
          product,
          s('brand', 'brand'),
          s('batch_no', 'batch_no'),
          s('expiry_date', 'expiry_date'),
          { key: 'quantity', numeric: true, value: (r) => qty(r.quantity) },
          m('cost_value', 'cost_value'),
          m('retail_value', 'retail_value'),
        ],
        rows: data.rows,
        summary: [
          ['cost_value', rupees(t.cost_value)],
          ['retail_value', rupees(t.retail_value)],
        ],
      }
    case 'expiry':
      return {
        columns: [
          product,
          s('batch_no', 'batch_no'),
          s('mfg_date', 'mfg_date'),
          s('expiry_date', 'expiry_date'),
          { key: 'days_left', numeric: true, value: (r) => String(r.days_left) },
          { key: 'quantity', numeric: true, value: (r) => qty(r.quantity) },
          m('cost_value', 'cost_value'),
        ],
        rows: data.rows,
        summary: [],
      }
    case 'gst':
      return {
        columns: [
          { key: 'direction', value: (r, l) => text(l, r.direction) },
          { key: 'tax_rate', numeric: true, value: (r) => `${r.tax_rate}%` },
          m('taxable', 'taxable'),
          m('tax', 'tax'),
        ],
        rows: [
          ...(data.output ?? []).map((r: any) => ({ ...r, direction: 'output_tax' })),
          ...(data.input ?? []).map((r: any) => ({ ...r, direction: 'input_tax' })),
        ],
        summary: [
          ['output_tax', rupees(t.output_tax)],
          ['input_tax', rupees(t.input_tax)],
          ['net_tax', rupees(t.net_tax)],
        ],
      }
    case 'khata':
      return {
        columns: [
          { key: 'customer', value: productName },
          s('phone', 'phone'),
          s('last_activity', 'last_activity'),
          m('balance', 'balance'),
        ],
        rows: data.rows,
        summary: [['balance', rupees(t.balance)]],
      }
  }
}

export function Reports() {
  const { t, lang, settings, fail } = useApp()
  const [kind, setKind] = useState<Kind>('sales')
  const [from, setFrom] = useState(isoDate().slice(0, 8) + '01')
  const [to, setTo] = useState(isoDate())
  const [data] = useLoad<{ kind: Kind; value: any }>(
    async () => ({ kind, value: await call(`reports.${kind}`, { from, to }) }),
    { kind: 'sales', value: { rows: [] } },
    [kind, from, to],
  )

  const ranged = kind === 'sales' || kind === 'profit' || kind === 'gst'
  const v = view(data.kind, { rows: [], ...data.value })
  const name = `rep_${data.kind}` as Key
  const html = () =>
    report(
      settings,
      ['report_title', [translate('en', name), translate('ur', name)]],
      ranged ? `<span class="ltr">${from} — ${to}</span>` : `<span class="ltr">${isoDate()}</span>`,
      v.columns,
      v.rows,
      v.summary,
    )
  const file = `${data.kind}-${isoDate()}`

  return (
    <Page
      title={t('nav_reports')}
      actions={
        <>
          <Button onClick={() => printA4(html(), settings).catch(fail)}>{t('print')}</Button>
          <Button variant="secondary" onClick={() => savePdf(html(), file).catch(fail)}>
            {t('save_pdf')}
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              downloadCsv(
                `${file}.csv`,
                v.columns.map((c) => t(c.key)),
                v.rows.map((r) => v.columns.map((c) => c.value(r, lang))),
              )
            }
          >
            {t('export_csv')}
          </Button>
        </>
      }
    >
      <Tabs
        value={kind}
        onChange={setKind}
        tabs={(['sales', 'profit', 'stock', 'expiry', 'gst', 'khata'] as Kind[]).map((k) => [k, t(`rep_${k}` as Key)])}
      />
      {ranged && (
        <div className="mb-3 flex flex-wrap gap-3">
          <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
          <TextField label={t('to')} type="date" value={to} onChange={setTo} />
        </div>
      )}
      {v.summary.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-3">
          {v.summary.map(([key, value]) => (
            <div key={key} className="card px-4 py-2">
              <div className="text-xs text-slate-500">{t(key)}</div>
              <div className="ltr text-lg font-bold">{value}</div>
            </div>
          ))}
        </div>
      )}
      <Table
        rows={v.rows}
        rowKey={(_, i) => i}
        columns={v.columns.map((c) => ({
          header: t(c.key),
          end: c.numeric,
          cell: (r: any) => <span className={c.numeric ? 'ltr' : ''}>{c.value(r, lang)}</span>,
        }))}
      />
    </Page>
  )
}
