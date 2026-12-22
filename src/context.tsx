// Application-wide state: language, theme, signed-in user, shop settings, toasts and confirmations.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, call, setSignedOutHandler, setToken } from './lib/api'
import { strings, translate, type Key, type Lang } from './i18n/strings'
import { rupees } from './lib/format'

export interface User {
  id: number
  username: string
  full_name: string
  role: string
  must_change_password: boolean
  permissions: string[]
}

export type Settings = Record<string, string>

interface Toast {
  id: number
  text: string
  kind: 'ok' | 'error' | 'info'
}

interface AppState {
  lang: Lang
  setLang: (l: Lang) => void
  t: (key: Key, x?: string) => string
  // Picks the Urdu or English variant of a record, falling back to whichever exists.
  pick: (en?: string | null, ur?: string | null) => string
  money: (paisa: number | null | undefined) => string
  dark: boolean
  setDark: (v: boolean) => void
  touch: boolean
  setTouch: (v: boolean) => void
  user: User | null
  setUser: (u: User | null) => void
  signIn: (username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  can: (permission: string) => boolean
  settings: Settings
  reloadSettings: () => Promise<void>
  toast: (text: string, kind?: Toast['kind']) => void
  fail: (e: unknown) => void
  errorText: (e: unknown) => string
  confirm: (message: string) => Promise<boolean>
}

const Ctx = createContext<AppState>(null!)
export const useApp = () => useContext(Ctx)

const stored = (key: string, def: string) => localStorage.getItem(key) ?? def

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(stored('lang', 'en') as Lang)
  const [dark, setDark] = useState(stored('dark', '0') === '1')
  const [touch, setTouch] = useState(stored('touch', '0') === '1')
  const [user, setUser] = useState<User | null>(null)
  const [settings, setSettings] = useState<Settings>({})
  const [toasts, setToasts] = useState<Toast[]>([])
  const [question, setQuestion] = useState<{ message: string; resolve: (v: boolean) => void } | null>(null)
  const nextId = useRef(0)

  useEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.dir = lang === 'ur' ? 'rtl' : 'ltr'
    root.classList.toggle('dark', dark)
    root.classList.toggle('touch', touch)
    document.title = translate(lang, 'app_name')
    localStorage.setItem('lang', lang)
    localStorage.setItem('dark', dark ? '1' : '0')
    localStorage.setItem('touch', touch ? '1' : '0')
  }, [lang, dark, touch])

  const t = useCallback((key: Key, x?: string) => translate(lang, key, x), [lang])

  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = ++nextId.current
    setToasts((list) => [...list.slice(-3), { id, text, kind }])
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500)
  }, [])

  const errorText = useCallback(
    (e: unknown) => {
      if (!(e instanceof ApiError)) return translate(lang, 'err_internal', String((e as Error)?.message ?? e))
      const key = `err_${e.code}` as Key
      if (!(key in strings)) return translate(lang, 'err_internal', e.code)
      // For missing or invalid fields the detail is a field name, which is translated too.
      const field = e.detail === 'name' ? 'name' : e.detail
      const detail = (e.code === 'required' || e.code === 'invalid_input') && field in strings
        ? translate(lang, field as Key)
        : e.detail
      return translate(lang, key, detail)
    },
    [lang],
  )

  const fail = useCallback((e: unknown) => toast(errorText(e), 'error'), [toast, errorText])

  const reloadSettings = useCallback(async () => setSettings(await call<Settings>('settings.get')), [])

  const clearSession = useCallback(() => {
    setToken('')
    setUser(null)
    sessionStorage.clear()
  }, [])

  useEffect(() => {
    setSignedOutHandler(clearSession)
  }, [clearSession])

  const signIn = useCallback(async (username: string, password: string) => {
    const result = await call<{ token: string; user: User }>('auth.login', { username, password })
    setToken(result.token)
    setUser(result.user)
    if (!result.user.must_change_password) await reloadSettings()
  }, [reloadSettings])

  const signOut = useCallback(async () => {
    await call('auth.logout').catch(() => {})
    clearSession()
  }, [clearSession])

  const value = useMemo<AppState>(
    () => ({
      lang, setLang, t,
      pick: (en, ur) => (lang === 'ur' ? ur || en : en || ur) || '',
      money: (p) => `${settings.currency_symbol || 'Rs'} ${rupees(p)}`,
      dark, setDark, touch, setTouch, user, setUser, signIn, signOut,
      can: (p) => !!user?.permissions.includes(p),
      settings, reloadSettings, toast, fail, errorText,
      confirm: (message) => new Promise<boolean>((resolve) => setQuestion({ message, resolve })),
    }),
    [lang, t, dark, touch, user, signIn, signOut, settings, reloadSettings, toast, fail, errorText],
  )

  const answer = (v: boolean) => {
    question?.resolve(v)
    setQuestion(null)
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      {question && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="alertdialog">
          <div className="card w-full max-w-md p-5">
            <p className="mb-5 text-lg">{question.message}</p>
            <div className="flex justify-end gap-3">
              <button className="btn bg-slate-200 dark:bg-slate-700" onClick={() => answer(false)} autoFocus>
                {t('cancel')}
              </button>
              <button className="btn bg-red-600 text-white" onClick={() => answer(true)}>
                {t('confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="pointer-events-none fixed bottom-4 end-4 z-[70] flex flex-col gap-2" aria-live="polite">
        {toasts.map((x) => (
          <div
            key={x.id}
            className={`max-w-sm rounded-lg px-4 py-3 text-white shadow-lg ${
              x.kind === 'error' ? 'bg-red-600' : x.kind === 'info' ? 'bg-amber-600' : 'bg-emerald-600'
            }`}
          >
            {x.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}
