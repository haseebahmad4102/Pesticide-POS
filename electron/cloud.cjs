// Uploads shop data to Supabase for the mobile web app and applies actions made on the phone.
// The shop computer stays the master copy and keeps working with no internet.
const fs = require('node:fs')

const INTERVAL_MS = 30_000
const BUCKET = 'pos-backups' // private storage bucket created by supabase/backup.sql
const KEEP_BACKUPS = 30
const BACKUP_NAME = /^\d{4}-\d{2}-\d{2}_[0-9a-f]{8}\.db$/

class CloudError extends Error {
  constructor(code, detail = '') {
    super(code)
    this.code = code
    this.detail = String(detail)
  }
}

function checkAddress(url, key) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new CloudError('cloud_bad_url')
  }
  const local = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) throw new CloudError('cloud_bad_url')
  // A secret key bypasses all database security and must never be used by an app.
  let role = ''
  try {
    role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()).role
  } catch {
    /* not a JWT: a new style key */
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') throw new CloudError('cloud_secret_key')
  return parsed.origin
}

// backend: from backend.cjs. secret: {encrypt, decrypt} for the stored sign-in token.
function createCloud({ backend, file, secret, fetchImpl = fetch }) {
  let config = null
  let access = { token: '', until: 0 }
  let running = null
  let timer = null
  // Cloud operations run one at a time: a sign-in token can only be renewed once.
  let chain = Promise.resolve()
  function exclusive(fn) {
    const result = chain.then(fn)
    chain = result.catch(() => {})
    return result
  }

  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    config = null
  }
  const save = () => fs.writeFileSync(file, JSON.stringify(config, null, 2))

  async function send(url, options, { timeout = 30_000, binary = false } = {}) {
    let response
    let data
    try {
      response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeout) })
      data = Buffer.from(await response.arrayBuffer())
    } catch (e) {
      throw new CloudError('cloud_offline', e.message)
    }
    if (binary && response.ok) return { status: response.status, ok: true, body: data }
    const text = data.toString('utf8')
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: response.status, ok: response.ok, body }
  }

  async function signIn(target, grant, data) {
    const r = await send(`${target.url}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: target.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!r.ok || !r.body?.access_token) {
      const detail = r.body?.error_description || r.body?.msg || r.status
      throw new CloudError(r.status >= 500 ? 'cloud_offline' : 'cloud_login', detail)
    }
    access = { token: r.body.access_token, until: Date.now() + (r.body.expires_in - 60) * 1000 }
    return r.body
  }

  async function ensureSignedIn() {
    if (access.token && Date.now() < access.until) return
    const body = await signIn(config, 'refresh_token', { refresh_token: secret.decrypt(config.session) })
    config.session = secret.encrypt(body.refresh_token)
    save()
  }

  async function rest(method, path, body, prefer, target = config) {
    const r = await send(`${target.url}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: target.key,
        Authorization: `Bearer ${access.token}`,
        'Content-Type': 'application/json',
        Prefer: prefer ?? 'return=minimal',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (r.ok) return r.body
    if (r.status === 401) access = { token: '', until: 0 }
    if (r.status === 404 || r.body?.code === 'PGRST205' || r.body?.code === '42P01') throw new CloudError('cloud_setup')
    throw new CloudError('cloud_error', r.body?.message || r.status)
  }

  const upsert = (table, rows) =>
    rows.length ? rest('POST', `${table}?on_conflict=id`, rows, 'resolution=merge-duplicates,return=minimal') : null

  async function local(method, params) {
    const reply = await backend.callInternal(method, params)
    if (!reply.ok) throw new CloudError('cloud_local', `${reply.error.code} ${reply.error.detail}`)
    return reply.result
  }

  async function syncOnce() {
    await ensureSignedIn()

    // 1. Apply what was done on the phone (the backend applies each action only once).
    const waiting = await rest('GET', 'pos_actions?status=eq.pending&order=created_at.asc&limit=100')
    const results = []
    for (const action of waiting) {
      const result = await local('sync.apply', {
        id: action.id,
        type: action.type,
        db_id: action.db_id,
        payload: action.payload,
      })
      results.push({ id: action.id, ...result })
    }

    // 2. Upload what changed on this computer.
    for (let round = 0; round < 500; round++) {
      const batch = await local('sync.export')
      if (batch.full) {
        for (const table of ['pos_sales', 'pos_ledger', 'pos_customers']) await rest('DELETE', `${table}?id=gt.0`)
      }
      await upsert('pos_customers', batch.customers.map((c) => ({ ...c, active: !!c.active })))
      await upsert('pos_ledger', batch.ledger)
      await upsert('pos_sales', batch.sales)
      await upsert('pos_shop', [{ id: 1, db_id: batch.db_id, ...batch.shop, last_sync: new Date().toISOString() }])
      await local('sync.commit', batch.cursor)
      if (!batch.more) {
        await rest('DELETE', `pos_sales?created_at=lt.${batch.keep_sales_from}`)
        break
      }
    }

    // 3. Only now tell the phone, so the updated balance is already there.
    for (const r of results) {
      await rest('PATCH', `pos_actions?id=eq.${encodeURIComponent(r.id)}`, {
        status: r.status,
        error: r.error,
        applied_at: new Date().toISOString(),
      })
    }
  }

  // File storage, used for database backups.
  async function storage(method, path, { body, type = 'application/json', headers, binary } = {}) {
    const r = await send(
      `${config.url}/storage/v1/${path}`,
      {
        method,
        headers: { apikey: config.key, Authorization: `Bearer ${access.token}`, 'Content-Type': type, ...headers },
        body,
      },
      { timeout: 180_000, binary },
    )
    if (r.ok) return r.body
    const message = String(r.body?.message ?? r.body?.error ?? r.status)
    if (/bucket not found|row-level security/i.test(message)) throw new CloudError('cloud_backup_setup')
    throw new CloudError('cloud_error', message)
  }

  async function listFiles() {
    const rows = await storage('POST', `object/list/${BUCKET}`, {
      body: JSON.stringify({ prefix: '', limit: 1000, sortBy: { column: 'name', order: 'desc' } }),
    })
    return rows
      .filter((r) => BACKUP_NAME.test(r.name))
      .map((r) => ({ name: r.name, size: r.metadata?.size ?? 0, updated: r.updated_at }))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
  }

  function connected() {
    if (!config) throw new CloudError('cloud_not_connected')
    return ensureSignedIn()
  }

  // Uploads a backup file: one per day for each database, so pressing again updates today's copy
  // and a different (for example new or empty) computer never overwrites it.
  async function uploadBackup(filePath) {
    const name = await exclusive(async () => {
      await connected()
      const { db_id } = await local('sync.export')
      const now = new Date()
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
      const target = `${day}_${db_id.slice(0, 8)}.db`
      await storage('POST', `object/${BUCKET}/${target}`, {
        body: fs.readFileSync(filePath),
        type: 'application/octet-stream',
        headers: { 'x-upsert': 'true' },
      })
      config.lastBackup = now.toISOString()
      save()
      // Tidy up old copies; a failure here does not matter because the new copy is safe.
      try {
        const old = (await listFiles()).map((f) => f.name).sort().reverse().slice(KEEP_BACKUPS)
        if (old.length) await storage('DELETE', `object/${BUCKET}`, { body: JSON.stringify({ prefixes: old }) })
      } catch {
        /* try again next time */
      }
      return target
    })
    await sync() // send the newest data to the mobile app too
    return { name, lastBackup: config?.lastBackup ?? null }
  }

  const listBackups = () => exclusive(async () => (await connected(), listFiles()))

  const downloadBackup = (name, target) =>
    exclusive(async () => {
      if (!BACKUP_NAME.test(name)) throw new CloudError('cloud_error', 'invalid file name')
      await connected()
      fs.writeFileSync(target, await storage('GET', `object/${BUCKET}/${name}`, { binary: true }))
    })

  function sync() {
    if (!config) return Promise.resolve(status())
    running ??= exclusive(() => (config ? syncOnce() : null))
      .then(() => {
        if (!config) return
        config.lastSync = new Date().toISOString()
        config.lastError = null
      })
      .catch((e) => {
        if (config) config.lastError = { code: e.code ?? 'cloud_error', detail: e.detail ?? e.message }
      })
      .then(() => {
        running = null
        if (config) save()
        return status()
      })
    return running
  }

  function status() {
    return {
      connected: !!config,
      url: config?.url ?? '',
      key: config?.key ?? '',
      email: config?.email ?? '',
      lastSync: config?.lastSync ?? null,
      lastError: config?.lastError ?? null,
      lastBackup: config?.lastBackup ?? null,
    }
  }

  async function connect({ url, key, email, password }) {
    key = String(key ?? '').trim()
    const target = { url: checkAddress(String(url ?? '').trim(), key), key }
    await exclusive(async () => {
      const body = await signIn(target, 'password', { email: String(email ?? '').trim(), password: String(password ?? '') })
      const member = await rest('GET', `pos_members?select=role&user_id=eq.${body.user.id}`, undefined, undefined, target)
      if (member[0]?.role !== 'shop') {
        access = { token: '', until: 0 }
        throw new CloudError('cloud_not_shop')
      }
      await local('sync.reset') // upload everything to this project
      config = { ...target, email: body.user.email, session: secret.encrypt(body.refresh_token), lastSync: null, lastError: null }
      save()
    })
    return sync()
  }

  const disconnect = () =>
    exclusive(() => {
      config = null
      access = { token: '', until: 0 }
      fs.rmSync(file, { force: true })
      return status()
    })

  return {
    status,
    sync,
    connect,
    disconnect,
    uploadBackup,
    listBackups,
    downloadBackup,
    start() {
      timer ??= setInterval(sync, INTERVAL_MS)
      sync()
    },
    stop() {
      clearInterval(timer)
      timer = null
    },
  }
}

module.exports = { createCloud }
