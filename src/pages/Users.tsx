import { useState } from 'react'
import { useApp } from '../context'
import { call } from '../lib/api'
import { Badge, Button, Field, Modal, Page, Table, Tabs, TextField, useAction, useLoad } from '../components/ui'
import { strings, type Key } from '../i18n/strings'

const ROLES = ['admin', 'manager', 'cashier', 'inventory']

export function Users() {
  const { t, can } = useApp()
  const [tab, setTab] = useState<'users' | 'logs'>(can('users') ? 'users' : 'logs')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [users, reload] = useLoad<any[]>(() => (can('users') ? call('users.list') : Promise.resolve([])), [])
  const [logs] = useLoad<any[]>(() => call('logs.list', { search }), [], [search, tab])

  const actionName = (action: string) => {
    const key = `log_${action}`
    return key in strings ? t(key as Key) : action
  }

  return (
    <Page title={t('nav_users')} actions={tab === 'users' && <Button onClick={() => setEditing({})}>+ {t('add_user')}</Button>}>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ...(can('users') ? ([['users', t('tab_users')]] as ['users', string][]) : []),
          ['logs', t('tab_logs')],
        ]}
      />
      {tab === 'users' ? (
        <Table
          rows={users}
          onRowClick={setEditing}
          columns={[
            { header: t('username'), cell: (u) => <span className="ltr">{u.username}</span> },
            { header: t('full_name'), cell: (u) => u.full_name },
            { header: t('role'), cell: (u) => t(`role_${u.role}` as Key) },
            { header: t('status'), cell: (u) => <Badge tone={u.active ? 'green' : 'slate'}>{t(u.active ? 'yes' : 'no')}</Badge> },
          ]}
        />
      ) : (
        <>
          <TextField className="mb-3 max-w-md" label={t('search')} value={search} onChange={setSearch} />
          <Table
            rows={logs}
            columns={[
              { header: t('date'), cell: (l) => <span className="ltr">{l.created_at}</span> },
              { header: t('user'), cell: (l) => <span className="ltr">{l.username}</span> },
              { header: t('action'), cell: (l) => actionName(l.action) },
              { header: t('details'), cell: (l) => <span dir="auto">{l.detail}</span> },
            ]}
          />
        </>
      )}
      {editing && (
        <UserForm
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}
    </Page>
  )
}

function UserForm({ account, onClose, onSaved }: { account: any; onClose: () => void; onSaved: () => void }) {
  const { t, toast } = useApp()
  const [f, setF] = useState({
    username: account.username ?? '',
    full_name: account.full_name ?? '',
    role: account.role ?? 'cashier',
    password: '',
    active: account.id ? !!account.active : true,
  })
  const [busy, run] = useAction()
  return (
    <Modal
      title={t(account.id ? 'edit' : 'add_user')}
      onClose={onClose}
      footer={
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await call('users.save', { ...f, id: account.id ?? 0 })
              toast(t('saved'))
              onSaved()
            })
          }
        >
          {t('save')}
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t('username')} value={f.username} onChange={(v) => setF({ ...f, username: v })} autoFocus />
        <TextField label={t('full_name')} value={f.full_name} onChange={(v) => setF({ ...f, full_name: v })} />
        <Field label={t('role')}>
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role_${r}` as Key)}
              </option>
            ))}
          </select>
        </Field>
        <TextField
          label={t('password')}
          type="password"
          value={f.password}
          onChange={(v) => setF({ ...f, password: v })}
          placeholder={account.id ? t('reset_password_hint') : ''}
        />
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
          {t('active')}
        </label>
      </div>
    </Modal>
  )
}
