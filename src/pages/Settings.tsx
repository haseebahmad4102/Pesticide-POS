import { useEffect, useState, type ReactNode } from 'react'
import { useApp, type Settings as ShopSettings } from '../context'
import { call, isDesktop } from '../lib/api'
import { isoDate } from '../lib/format'
import { Button, Field, Page, TextField, useAction } from '../components/ui'
import { printReceipt } from '../print/print'
import { ChangePasswordForm } from './Login'
import { CloudSync } from './CloudSync'
import { BackupPanel } from './BackupPanel'
import type { Key } from '../i18n/strings'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card mb-4 p-4">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function Settings() {
  const { t, lang, setLang, dark, setDark, touch, setTouch, can, settings, reloadSettings, toast, fail } = useApp()
  const [f, setF] = useState<ShopSettings>(settings)
  const [printers, setPrinters] = useState<{ name: string; displayName: string }[]>([])
  const [busy, run] = useAction()
  const admin = can('settings')

  useEffect(() => setF(settings), [settings])
  useEffect(() => {
    window.pos?.listPrinters().then(setPrinters).catch(() => {})
  }, [])

  const text = (key: string, label: Key, type = 'text', dir?: string) => (
    <TextField label={t(label)} type={type} dir={dir} value={f[key] ?? ''} onChange={(v) => setF((s) => ({ ...s, [key]: v }))} />
  )
  const choice = (key: string, label: Key, options: [string, string][]) => (
    <Field label={t(label)}>
      <select className="input" value={f[key] ?? ''} onChange={(e) => setF((s) => ({ ...s, [key]: e.target.value }))}>
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  )
  const check = (key: string, label: Key) => (
    <label className="flex items-center gap-2 py-2">
      <input type="checkbox" className="h-5 w-5" checked={f[key] === '1'} onChange={(e) => setF((s) => ({ ...s, [key]: e.target.checked ? '1' : '0' }))} />
      {t(label)}
    </label>
  )

  const save = () =>
    run(async () => {
      const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => settings[k] !== v))
      await call('settings.save', changed)
      await reloadSettings()
      toast(t('saved'))
    })

  const printerOptions: [string, string][] = [['', t('ask_each_time')], ...printers.map((p) => [p.name, p.displayName] as [string, string])]

  const testPrint = () =>
    printReceipt(
      {
        invoice_no: 'TEST', created_at: isoDate(), gross: 10000, discount: 0, tax_total: 0, total: 10000, paid: 10000,
        tendered: 10000, payment_mode: 'cash',
        items: [{ name_en: 'Test item', name_ur: 'آزمائشی آئٹم', quantity: 1, unit_price: 10000, discount: 0, total: 10000 }],
      },
      settings,
    ).catch(fail)

  return (
    <Page title={t('nav_settings')} actions={admin && <Button onClick={save} disabled={busy}>{t('save')}</Button>}>
      <div className="grid gap-x-4 xl:grid-cols-2">
        <div>
          <Section title={t('language')}>
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="secondary" onClick={() => setLang(lang === 'en' ? 'ur' : 'en')}>
                {t('language')}
              </Button>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-5 w-5" checked={dark} onChange={(e) => setDark(e.target.checked)} />
                {t('dark_mode')}
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-5 w-5" checked={touch} onChange={(e) => setTouch(e.target.checked)} />
                {t('touch_mode')}
              </label>
            </div>
          </Section>

          {admin && (
            <>
              <Section title={t('shop_info')}>
                <div className="grid gap-3 sm:grid-cols-2">
                  {text('shop_name_en', 'shop_name_en')}
                  {text('shop_name_ur', 'shop_name_ur', 'text', 'rtl')}
                  {text('shop_address_en', 'shop_address_en')}
                  {text('shop_address_ur', 'shop_address_ur', 'text', 'rtl')}
                  {text('shop_phone', 'shop_phone')}
                  {text('shop_ntn', 'shop_ntn')}
                  {text('shop_strn', 'shop_strn')}
                </div>
              </Section>
              <Section title={t('billing_settings')}>
                <div className="grid gap-3 sm:grid-cols-2">
                  {text('currency_symbol', 'currency_symbol')}
                  {text('cashier_max_discount_percent', 'cashier_max_discount', 'number')}
                  {text('expiry_alert_days', 'expiry_alert_days', 'number')}
                  {choice('invoice_language', 'invoice_language', [
                    ['both', t('lang_both')],
                    ['en', t('lang_en')],
                    ['ur', t('lang_ur')],
                  ])}
                  {text('invoice_footer_en', 'invoice_footer_en')}
                  {text('invoice_footer_ur', 'invoice_footer_ur', 'text', 'rtl')}
                </div>
                {check('tax_inclusive', 'tax_inclusive')}
              </Section>
            </>
          )}
        </div>

        <div>
          {admin && (
            <Section title={t('printing')}>
              <div className="grid gap-3 sm:grid-cols-2">
                {choice('printer_mode', 'printer_mode', [
                  ['system', t('mode_system')],
                  ['escpos_windows', t('mode_escpos_windows')],
                  ['escpos_network', t('mode_escpos_network')],
                ])}
                {choice('receipt_width_mm', 'paper_width', [
                  ['80', '80 mm'],
                  ['58', '58 mm'],
                ])}
                {f.printer_mode === 'escpos_network' ? (
                  <>
                    {text('network_printer_host', 'printer_host')}
                    {text('network_printer_port', 'printer_port', 'number')}
                  </>
                ) : (
                  choice('receipt_printer', 'receipt_printer', printerOptions)
                )}
                {choice('a4_printer', 'a4_printer', printerOptions)}
              </div>
              {!isDesktop() && <p className="mt-2 text-sm text-slate-500">{t('desktop_only')}</p>}
              {check('open_cash_drawer', 'open_drawer')}
              {check('auto_print_receipt', 'auto_print')}
              <Button variant="secondary" onClick={testPrint}>
                {t('test_print')}
              </Button>
            </Section>
          )}

          {admin && (
            <Section title={t('cloud_title')}>
              <CloudSync />
            </Section>
          )}

          {can('backup') && (
            <Section title={t('backup_restore')}>
              <BackupPanel />
            </Section>
          )}

          <Section title={t('change_password')}>
            <div className="max-w-sm">
              <ChangePasswordForm onDone={() => {}} />
            </div>
          </Section>
        </div>
      </div>
    </Page>
  )
}
