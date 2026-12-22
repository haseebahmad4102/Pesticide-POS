import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { Button, TextField, useAction } from '../components/ui'

export function Login() {
  const { t, lang, setLang, signIn, pick } = useApp()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [shop, setShop] = useState<any>(null)
  const [busy, run] = useAction()

  useEffect(() => {
    call('system.info').then(setShop).catch(() => {})
  }, [])

  return (
    <div className="flex h-screen items-center justify-center bg-gradient-to-br from-emerald-800 to-emerald-950 p-4">
      <form
        className="card w-full max-w-sm space-y-4 p-6"
        onSubmit={(e) => {
          e.preventDefault()
          run(() => signIn(username.trim(), password))
        }}
      >
        <div className="text-center">
          <div className="text-4xl">🌾</div>
          <h1 className="text-2xl font-bold">{t('app_name')}</h1>
          {shop && <p className="text-slate-500">{pick(shop.shop_name_en, shop.shop_name_ur)}</p>}
        </div>
        <TextField label={t('username')} value={username} onChange={setUsername} autoFocus />
        <TextField label={t('password')} value={password} onChange={setPassword} type="password" />
        <button type="submit" className="btn w-full bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy || !username || !password}>
          {t('sign_in')}
        </button>
        <p className="text-center text-xs text-slate-500">{t('first_login_hint')}</p>
        <Button variant="secondary" className="w-full" onClick={() => setLang(lang === 'en' ? 'ur' : 'en')}>
          {t('language')}
        </Button>
      </form>
    </div>
  )
}

export function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const { t, toast } = useApp()
  const [oldPw, setOld] = useState('')
  const [newPw, setNew] = useState('')
  const [again, setAgain] = useState('')
  const [busy, run] = useAction()

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (newPw !== again) return toast(t('password_mismatch'), 'error')
        run(async () => {
          await call('auth.changePassword', { old_password: oldPw, new_password: newPw })
          toast(t('saved'))
          setOld('')
          setNew('')
          setAgain('')
          onDone()
        })
      }}
    >
      <TextField label={t('old_password')} value={oldPw} onChange={setOld} type="password" />
      <TextField label={t('new_password')} value={newPw} onChange={setNew} type="password" />
      <TextField label={t('confirm_password')} value={again} onChange={setAgain} type="password" />
      <button type="submit" className="btn bg-emerald-600 text-white" disabled={busy || !oldPw || !newPw}>
        {t('change_password')}
      </button>
    </form>
  )
}

export function ForcePasswordChange() {
  const { t, setUser, reloadSettings, signOut, fail } = useApp()
  return (
    <div className="flex h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm space-y-4 p-6">
        <p className="font-semibold">{t('must_change')}</p>
        <ChangePasswordForm
          onDone={async () => {
            try {
              const me = await call('auth.me')
              await reloadSettings()
              setUser(me)
            } catch (e) {
              fail(e)
            }
          }}
        />
        <Button variant="ghost" onClick={signOut}>
          {t('logout')}
        </Button>
      </div>
    </div>
  )
}
