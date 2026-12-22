import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { ApiError, cloudCall, isDesktop, type CloudStatus } from '../lib/api'
import { Button, TextField, useAction } from '../components/ui'

// Settings panel that connects the shop computer to the cloud copy used by the mobile app.
export function CloudSync() {
  const { t, errorText, fail, confirm } = useApp()
  const [status, setStatus] = useState<CloudStatus | null>(null)
  const [f, setF] = useState({ url: '', key: '', email: '', password: '' })
  const [busy, run] = useAction()

  useEffect(() => {
    if (!isDesktop()) return
    const refresh = () => cloudCall('status').then(setStatus)
    refresh().catch(fail)
    const timer = setInterval(() => refresh().catch(() => {}), 10_000)
    return () => clearInterval(timer)
  }, [fail])

  if (!isDesktop()) return <p className="text-sm text-slate-500">{t('desktop_only')}</p>

  const field = (name: keyof typeof f, label: 'cloud_url' | 'cloud_key' | 'cloud_email' | 'cloud_password', type = 'text') => (
    <TextField label={t(label)} type={type} dir="ltr" value={f[name]} onChange={(v) => setF((s) => ({ ...s, [name]: v }))} />
  )
  const problem = status?.lastError

  return (
    <>
      <p className="mb-3 text-sm text-slate-500">{t('cloud_intro')}</p>
      {status?.connected ? (
        <>
          <p>{t('cloud_connected', status.email)}</p>
          <p className="text-sm text-slate-500">
            {t('cloud_last_sync', status.lastSync ? new Date(status.lastSync).toLocaleString('en-PK') : t('cloud_never'))}
          </p>
          {problem && <p className="mt-1 text-sm text-red-600">{errorText(new ApiError(problem.code, problem.detail))}</p>}
          <div className="mt-3 flex flex-wrap gap-3">
            <Button disabled={busy} onClick={() => run(async () => setStatus(await cloudCall('sync')))}>
              {t('cloud_sync_now')}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (await confirm(t('cloud_disconnect_warning'))) setStatus(await cloudCall('disconnect'))
                })
              }
            >
              {t('cloud_disconnect')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('url', 'cloud_url')}
            {field('key', 'cloud_key')}
            {field('email', 'cloud_email')}
            {field('password', 'cloud_password', 'password')}
          </div>
          <Button
            className="mt-3"
            disabled={busy || !f.url || !f.key || !f.email || !f.password}
            onClick={() =>
              run(async () => {
                setStatus(await cloudCall('connect', f))
                setF((s) => ({ ...s, password: '' }))
              })
            }
          >
            {t('cloud_connect')}
          </Button>
        </>
      )}
    </>
  )
}
