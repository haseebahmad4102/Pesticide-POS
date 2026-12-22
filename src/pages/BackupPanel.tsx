import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../context'
import { call, cloudBackup, isDesktop, type CloudBackupFile } from '../lib/api'
import { isoDate } from '../lib/format'
import { Button, TextField, useAction, useLoad } from '../components/ui'

const when = (iso: string) => new Date(iso).toLocaleString('en-PK')

// Settings section: backup to cloud storage or a file, and restore from either.
export function BackupPanel() {
  const { t, can, toast, confirm, signOut } = useApp()
  const [path, setPath] = useState('')
  const [info] = useLoad<any>(() => call('system.info'), null)
  const [cloud, setCloud] = useState<{ connected: boolean; lastBackup: string | null } | null>(null)
  const [files, setFiles] = useState<CloudBackupFile[] | null>(null)
  const [busy, run] = useAction()

  const refresh = useCallback(() => {
    if (isDesktop()) cloudBackup<NonNullable<typeof cloud>>('state').then(setCloud).catch(() => {})
  }, [])
  useEffect(() => {
    refresh()
    // The connection can be made in the panel above while this one is open.
    const timer = setInterval(refresh, 5000)
    return () => clearInterval(timer)
  }, [refresh])

  const saveFile = () =>
    run(async () => {
      const name = `pos-backup-${isoDate()}.db`
      const target = window.pos ? await window.pos.chooseSaveFile(name) : path
      if (!target) return
      await call('system.backup', { path: target })
      toast(t('backup_done', target))
    })

  const toCloud = () =>
    run(async () => {
      await cloudBackup('backup')
      setFiles(null)
      refresh()
      toast(t('cloud_backup_done'))
    })

  const finishRestore = async () => {
    toast(t('restore_done'), 'info')
    await signOut()
  }

  const restoreFile = () =>
    run(async () => {
      const source = window.pos ? await window.pos.chooseOpenFile() : path
      if (!source || !(await confirm(t('restore_warning')))) return
      await call('system.restore', { path: source })
      await finishRestore()
    })

  const restoreCloud = (name: string) =>
    run(async () => {
      if (!(await confirm(t('restore_warning')))) return
      await cloudBackup('restore', name)
      await finishRestore()
    })

  const online = !!cloud?.connected

  return (
    <>
      {!isDesktop() && <TextField className="mb-3" label={t('backup_path')} value={path} onChange={setPath} />}
      <div className="flex flex-wrap gap-3">
        <Button onClick={online ? toCloud : saveFile} disabled={busy}>
          {t('backup_now')}
        </Button>
        {online && (
          <Button variant="secondary" onClick={saveFile} disabled={busy}>
            {t('backup_save_file')}
          </Button>
        )}
        {online && can('restore') && (
          <Button variant="secondary" disabled={busy} onClick={() => run(async () => setFiles(await cloudBackup<CloudBackupFile[]>('list')))}>
            {t('restore_from_cloud')}
          </Button>
        )}
        {can('restore') && (
          <Button variant="danger" onClick={restoreFile} disabled={busy}>
            {t('restore_backup')}
          </Button>
        )}
      </div>
      {online && <p className="mt-3">{t('cloud_last_backup', cloud.lastBackup ? when(cloud.lastBackup) : t('cloud_never'))}</p>}
      {isDesktop() && cloud && !online && <p className="mt-3 text-sm text-slate-500">{t('backup_connect_hint')}</p>}
      {files && (
        <ul className="mt-3 max-h-60 overflow-auto">
          {!files.length && <li className="text-slate-500">{t('no_cloud_backups')}</li>}
          {files.map((f) => (
            <li key={f.name} className="flex items-center justify-between gap-3 border-t border-slate-200 py-2 dark:border-slate-800">
              <span className="ltr">
                {when(f.updated)} · {Math.ceil(f.size / 1024)} KB
              </span>
              <Button variant="danger" small disabled={busy} onClick={() => restoreCloud(f.name)}>
                {t('restore_this')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {info && (
        <p className="mt-3 text-sm text-slate-500">
          {t('auto_backup_note')} <span className="ltr break-all">{info.data_dir}/backups</span>
        </p>
      )}
    </>
  )
}
