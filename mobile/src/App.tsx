import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import * as cloud from './cloud'
import { strings, type Key, type Lang } from './strings'
import { Ctx, pick, useApp, type AppState, type Data } from './context'
import { Sales } from './Sales'
import { Khata } from './Khata'

const empty: Data = { shop: null, customers: [], actions: [] }
const STALE_MS = 5 * 60_000

export function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('khata.lang') === 'ur' ? 'ur' : 'en'))
  const [stage, setStage] = useState<'loading' | 'setup' | 'login' | 'ready'>('loading')
  const [tab, setTab] = useState<'sales' | 'khata'>('sales')
  const [data, setData] = useState<Data>(empty)
  const [error, setError] = useState<unknown>(null)
  const [version, setVersion] = useState(0) // bumps on every refresh so screens reload

  useEffect(() => {
    localStorage.setItem('khata.lang', lang)
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr'
    const dark = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', dark.matches)
    apply()
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [lang])

  const t = useCallback(
    (key: Key, x?: string) => {
      const text: string = strings[key][lang === 'en' ? 0 : 1]
      return x === undefined ? text : text.replace('{x}', x)
    },
    [lang],
  )
  const errorText = useCallback(
    (e: unknown) => t(e instanceof cloud.CloudError ? `err_${e.code}` : e instanceof TypeError ? 'err_bad_url' : 'err_server'),
    [t],
  )

  useEffect(() => {
    cloud.setSignedOutHandler(() => {
      setData(empty)
      setStage('login')
    })
    cloud.loadConfig().then((c) => setStage(!c ? 'setup' : cloud.signedIn() ? 'ready' : 'login'))
  }, [])

  const reload = useCallback(async () => {
    try {
      const [shop, customers, actions] = await Promise.all([
        cloud.select<cloud.Shop>('pos_shop', 'select=*'),
        cloud.selectAll<cloud.Customer>('pos_customers', 'select=*&order=id'),
        cloud.select<cloud.Action>('pos_actions', 'select=*&order=created_at.desc&limit=200'),
      ])
      setData({ shop: shop[0] ?? null, customers, actions })
      setError(null)
      setVersion((v) => v + 1)
    } catch (e) {
      setError(e)
    }
  }, [])

  useEffect(() => {
    if (stage !== 'ready') return
    reload()
    const refresh = () => document.visibilityState === 'visible' && reload()
    const timer = setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [stage, reload])

  const state = useMemo<AppState>(() => ({ lang, t, errorText, data, reload }), [lang, t, errorText, data, reload])

  const language = (
    <button className="btn-plain" onClick={() => setLang(lang === 'en' ? 'ur' : 'en')}>
      {t('other_language')}
    </button>
  )

  let screen
  if (stage === 'loading') screen = null
  else if (stage === 'setup') screen = <Setup onDone={() => setStage('login')} language={language} />
  else if (stage === 'login')
    screen = (
      <Login
        language={language}
        onDone={() => setStage('ready')}
        onChangeProject={() => {
          cloud.forgetConfig()
          setStage('setup')
        }}
      />
    )
  else {
    const shop = data.shop
    const last = shop ? new Date(shop.last_sync) : null
    screen = (
      <div className="mx-auto max-w-xl pb-24">
        <header className="sticky top-0 z-10 bg-emerald-800 px-4 py-3 text-white" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="truncate text-lg font-bold">{shop ? pick(lang, shop.name_en, shop.name_ur) : t('app')}</h1>
            <div className="flex shrink-0 gap-2">
              {language}
              <button className="btn-plain" onClick={reload}>
                {t('refresh')}
              </button>
              <button className="btn-plain" onClick={cloud.signOut}>
                {t('sign_out')}
              </button>
            </div>
          </div>
          {last && <p className="mt-1 text-xs opacity-80">{t('updated', `\u2066${last.toLocaleString('en-PK')}\u2069`)}</p>}
        </header>
        <main className="p-3">
          {!!error && <p className="card mb-3 border-red-400 p-3 text-red-600">{errorText(error)}</p>}
          {last && Date.now() - last.getTime() > STALE_MS && (
            <p className="card mb-3 border-amber-400 p-3 text-sm text-amber-700 dark:text-amber-400">{t('stale')}</p>
          )}
          {version > 0 && !shop && <p className="card p-4">{t('no_data')}</p>}
          {shop && (tab === 'sales' ? <Sales version={version} /> : <Khata version={version} />)}
        </main>
        <nav className="fixed inset-x-0 bottom-0 flex border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          {(['sales', 'khata'] as const).map((name) => (
            <button
              key={name}
              className={`min-h-14 flex-1 text-lg font-medium ${tab === name ? 'border-t-4 border-emerald-600 text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}
              onClick={() => setTab(name)}
            >
              {t(`tab_${name}`)}
            </button>
          ))}
        </nav>
      </div>
    )
  }

  return <Ctx.Provider value={state}>{screen}</Ctx.Provider>
}

function Setup({ onDone, language }: { onDone: () => void; language: React.ReactNode }) {
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [error, setError] = useState<unknown>(null)
  return (
    <Panel
      title="setup_title"
      language={language}
      error={error}
      onSubmit={() => {
        try {
          cloud.saveConfig({ url, key })
          onDone()
        } catch (e) {
          setError(e)
        }
      }}
    >
      <Input label="setup_url" value={url} onChange={setUrl} type="url" />
      <Input label="setup_key" value={key} onChange={setKey} />
      <SubmitButton label="setup_save" disabled={!url || !key} />
    </Panel>
  )
}

function Login({ onDone, onChangeProject, language }: { onDone: () => void; onChangeProject: () => void; language: React.ReactNode }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  return (
    <Panel
      title="app"
      language={language}
      error={error}
      onSubmit={async () => {
        setBusy(true)
        setError(null)
        try {
          await cloud.signIn(email, password)
          onDone()
        } catch (e) {
          setError(e)
          setBusy(false)
        }
      }}
    >
      <Input label="email" value={email} onChange={setEmail} type="email" />
      <Input label="password" value={password} onChange={setPassword} type="password" />
      <SubmitButton label="sign_in" disabled={busy || !email || !password} />
      <ChangeProject onClick={onChangeProject} />
    </Panel>
  )
}

function Panel({ title, language, error, onSubmit, children }: { title: Key; language: React.ReactNode; error: unknown; onSubmit: () => void; children: React.ReactNode }) {
  const { t, errorText } = useApp()
  return (
    <form
      className="mx-auto flex max-w-sm flex-col gap-4 p-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">{t(title)}</h1>
        {language}
      </div>
      {!!error && <p className="text-red-600">{errorText(error)}</p>}
      {children}
    </form>
  )
}

function Input({ label, value, onChange, type = 'text' }: { label: Key; value: string; onChange: (v: string) => void; type?: string }) {
  const { t } = useApp()
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-slate-500">{t(label)}</span>
      <input className="input" dir="ltr" type={type} value={value} autoCapitalize="none" onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function SubmitButton({ label, disabled }: { label: Key; disabled: boolean }) {
  const { t } = useApp()
  return (
    <button className="btn" disabled={disabled}>
      {t(label)}
    </button>
  )
}

function ChangeProject({ onClick }: { onClick: () => void }) {
  const { t } = useApp()
  return (
    <button type="button" className="text-sm text-slate-500 underline" onClick={onClick}>
      {t('change_project')}
    </button>
  )
}
