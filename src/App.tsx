import { useEffect, useRef, useState } from 'react'
import { useApp } from './context'
import { call } from './lib/api'
import { Button, Modal } from './components/ui'
import { ForcePasswordChange, Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Billing } from './pages/Billing'
import { Sales } from './pages/Sales'
import { Products } from './pages/Products'
import { Inventory } from './pages/Inventory'
import { Customers } from './pages/Parties'
import { Purchases } from './pages/Purchases'
import { Leases } from './pages/Leases'
import { Reports } from './pages/Reports'
import { Users } from './pages/Users'
import { Settings } from './pages/Settings'
import type { Key } from './i18n/strings'

// id, label, icon, permissions (any of them)
const PAGES: [string, Key, string, string[]][] = [
  ['dashboard', 'nav_dashboard', '📊', ['dashboard']],
  ['billing', 'nav_billing', '🧾', ['sales']],
  ['sales', 'nav_sales', '↩️', ['sales']],
  ['products', 'nav_products', '🧴', ['products.view']],
  ['inventory', 'nav_inventory', '📦', ['inventory.view']],
  ['customers', 'nav_customers', '👨‍🌾', ['customers']],
  ['purchases', 'nav_purchases', '🚚', ['purchases', 'suppliers']],
  ['leases', 'nav_leases', '🚿', ['leases']],
  ['reports', 'nav_reports', '📈', ['reports']],
  ['users', 'nav_users', '👥', ['users', 'logs']],
  ['settings', 'nav_settings', '⚙️', []],
]

const SHORTCUTS: [string, Key][] = [
  ['F1', 'sk_help'],
  ['F10', 'sk_goto'],
  ['Ctrl + L', 'sk_lang'],
  ['F2', 'sk_search'],
  ['F3', 'sk_customer'],
  ['F4', 'sk_hold'],
  ['F6', 'sk_drafts'],
  ['F7', 'sk_mode'],
  ['F8', 'sk_clear'],
  ['F9', 'sk_complete'],
]

export function App() {
  const { user } = useApp()
  if (!user) return <Login />
  if (user.must_change_password) return <ForcePasswordChange />
  return <Shell key={user.id} />
}

function Shell() {
  const { t, lang, setLang, dark, setDark, user, can, signOut, toast } = useApp()
  const allowed = PAGES.filter(([, , , perms]) => perms.length === 0 || perms.some(can))
  const [page, setPage] = useState(can('sales') && user?.role === 'cashier' ? 'billing' : 'dashboard')
  const [help, setHelp] = useState(false)
  const [alertCount, setAlertCount] = useState(0)
  const notified = useRef(false)

  // Alert badge and a one-time desktop notification; refreshed every few minutes and on navigation.
  useEffect(() => {
    let current = true
    const check = async () => {
      try {
        const a = await call('alerts.get')
        if (!current) return
        const total = a.low_stock.length + a.expired.length + a.expiring.length + a.overdue_leases.length
        setAlertCount(total)
        if (!notified.current && total > 0) {
          notified.current = true
          const message = t('alert_notification')
            .replace('{a}', a.low_stock.length)
            .replace('{b}', a.expired.length)
            .replace('{c}', a.expiring.length)
          toast(message, 'info')
          if ('Notification' in window && Notification.permission === 'granted') new Notification(t('alerts'), { body: message })
        }
      } catch {
        /* the next refresh will try again */
      }
    }
    check()
    const timer = setInterval(check, 5 * 60 * 1000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [page, t, toast])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        setHelp(true)
      } else if (e.key === 'F10' && can('sales')) {
        e.preventDefault()
        setPage('billing')
      } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        setLang(lang === 'en' ? 'ur' : 'en')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lang, setLang, can])

  const screens: Record<string, JSX.Element> = {
    dashboard: <Dashboard go={setPage} />,
    billing: <Billing />,
    sales: <Sales />,
    products: <Products />,
    inventory: <Inventory />,
    customers: <Customers />,
    purchases: <Purchases />,
    leases: <Leases />,
    reports: <Reports />,
    users: <Users />,
    settings: <Settings />,
  }

  return (
    <div className="flex h-screen">
      <nav className="flex w-16 shrink-0 flex-col overflow-y-auto bg-emerald-900 text-emerald-50 md:w-56">
        <div className="px-3 py-4 text-center text-lg font-bold">
          🌾 <span className="hidden md:inline">{t('app_name')}</span>
        </div>
        {allowed.map(([id, label, icon]) => (
          <button
            type="button"
            key={id}
            onClick={() => setPage(id)}
            title={t(label)}
            aria-current={page === id ? 'page' : undefined}
            className={`flex items-center gap-3 px-4 py-2.5 text-start hover:bg-emerald-800 ${page === id ? 'bg-emerald-700 font-semibold' : ''}`}
          >
            <span className="text-xl">{icon}</span>
            <span className="hidden md:inline">{t(label)}</span>
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <span className="me-auto text-sm text-slate-500">
            {user?.full_name || user?.username} · {t(`role_${user?.role}` as Key)}
          </span>
          {can('inventory.view') && (
            <Button small variant="ghost" onClick={() => setPage('inventory')} title={t('alerts')}>
              🔔 {alertCount > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs text-white">{alertCount}</span>}
            </Button>
          )}
          <Button small variant="secondary" onClick={() => setLang(lang === 'en' ? 'ur' : 'en')} title="Ctrl+L">
            {t('language')}
          </Button>
          <Button small variant="ghost" onClick={() => setDark(!dark)} title={t(dark ? 'light_mode' : 'dark_mode')} aria-label={t(dark ? 'light_mode' : 'dark_mode')}>
            {dark ? '☀️' : '🌙'}
          </Button>
          <Button small variant="ghost" onClick={() => setHelp(true)} title={t('shortcuts')} aria-label={t('shortcuts')}>
            ⌨️
          </Button>
          <Button small variant="ghost" onClick={signOut}>
            {t('logout')}
          </Button>
        </header>
        <main className="min-h-0 flex-1">{screens[page]}</main>
      </div>
      {help && (
        <Modal title={t('shortcuts')} onClose={() => setHelp(false)}>
          {SHORTCUTS.map(([key, label]) => (
            <div key={key} className="flex justify-between border-b border-slate-100 py-1.5 dark:border-slate-800">
              <span>{t(label)}</span>
              <kbd className="ltr rounded bg-slate-200 px-2 font-mono dark:bg-slate-700">{key}</kbd>
            </div>
          ))}
        </Modal>
      )}
    </div>
  )
}
