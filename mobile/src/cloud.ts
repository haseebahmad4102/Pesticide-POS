// Minimal Supabase client: sign-in and table access over HTTPS.
export interface Config {
  url: string
  key: string
}
interface Session {
  access: string
  refresh: string
  until: number
}

export class CloudError extends Error {
  constructor(public code: 'offline' | 'login' | 'signed_out' | 'setup' | 'server' | 'duplicate' | 'secret_key') {
    super(code)
  }
}

const CONFIG = 'khata.config'
const SESSION = 'khata.session'
const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

let config: Config | null = null
let onSignedOut = () => {}
export const setSignedOutHandler = (fn: () => void) => (onSignedOut = fn)

export function checkConfig(c: Config): Config {
  const url = new URL(c.url.trim())
  const key = c.key.trim()
  let role = ''
  try {
    role = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role
  } catch {
    // not a JWT: a new style key
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') throw new CloudError('secret_key')
  return { url: url.origin, key }
}

// A config.json published with the site wins; otherwise what was typed on this phone.
export async function loadConfig(): Promise<Config | null> {
  try {
    const file: Config = await (await fetch('./config.json', { cache: 'no-store' })).json()
    if (file.url && file.key) return (config = checkConfig(file))
  } catch {
    // no usable file
  }
  return (config = read<Config>(CONFIG))
}

export function saveConfig(c: Config) {
  config = checkConfig(c)
  localStorage.setItem(CONFIG, JSON.stringify(config))
}

export function forgetConfig() {
  localStorage.removeItem(CONFIG)
  localStorage.removeItem(SESSION)
}

export const signedIn = () => !!read<Session>(SESSION)

export function signOut() {
  localStorage.removeItem(SESSION)
  onSignedOut()
}

async function send(path: string, init: RequestInit) {
  try {
    return await fetch(`${config!.url}${path}`, init)
  } catch {
    throw new CloudError('offline')
  }
}

async function token(grant: 'password' | 'refresh_token', body: object): Promise<Session> {
  const r = await send(`/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: config!.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (r.status >= 500) throw new CloudError('server')
  const data = await r.json().catch(() => ({}))
  if (!r.ok || !data.access_token) throw new CloudError('login')
  const session = { access: data.access_token, refresh: data.refresh_token, until: Date.now() + (data.expires_in - 60) * 1000 }
  localStorage.setItem(SESSION, JSON.stringify(session))
  return session
}

export const signIn = (email: string, password: string) => token('password', { email: email.trim(), password })

// A refresh token can be used only once, so concurrent requests share one refresh.
let refreshing: Promise<Session> | null = null

async function session(): Promise<Session> {
  const s = read<Session>(SESSION)
  if (s && Date.now() < s.until) return s
  if (!s) {
    onSignedOut()
    throw new CloudError('signed_out')
  }
  refreshing ??= token('refresh_token', { refresh_token: s.refresh }).finally(() => (refreshing = null))
  try {
    return await refreshing
  } catch (e) {
    if (e instanceof CloudError && e.code === 'login') {
      signOut()
      throw new CloudError('signed_out')
    }
    throw e
  }
}

async function rest(method: string, path: string, body?: unknown) {
  const s = await session()
  const r = await send(`/rest/v1/${path}`, {
    method,
    headers: {
      apikey: config!.key,
      Authorization: `Bearer ${s.access}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (r.ok) return method === 'GET' ? r.json() : null
  if (r.status === 401) {
    signOut()
    throw new CloudError('signed_out')
  }
  if (r.status === 409) throw new CloudError('duplicate')
  if (r.status === 404) throw new CloudError('setup')
  throw new CloudError('server')
}

// Reads every matching row (the API returns at most 1000 per request).
export async function selectAll<T>(table: string, query: string): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += 1000) {
    const page: T[] = await rest('GET', `${table}?${query}&limit=1000&offset=${offset}`)
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}

export const select = <T>(table: string, query: string): Promise<T[]> => rest('GET', `${table}?${query}`)

// The id is chosen by the phone, so sending the same action twice cannot record it twice.
export async function addAction(id: string, db_id: string, type: 'new_customer' | 'payment', payload: object) {
  try {
    await rest('POST', 'pos_actions', { id, db_id, type, payload })
  } catch (e) {
    if (!(e instanceof CloudError && e.code === 'duplicate')) throw e
  }
}

export interface Shop {
  db_id: string
  name_en: string
  name_ur: string
  currency: string
  last_sync: string
}
export interface Customer {
  id: number
  name_en: string
  name_ur: string
  phone: string
  address: string
  active: boolean
  balance: number
}
export interface LedgerRow {
  id: number
  type: string
  amount: number
  note: string
  ref: string
  created_at: string
}
export interface Sale {
  id: number
  invoice_no: string
  customer_name: string
  payment_mode: string
  total: number
  paid: number
  returned: number
  created_at: string
  items: { name_en: string; name_ur: string; quantity: number; unit_price: number; total: number }[]
}
export interface Action {
  id: string
  db_id: string
  type: 'new_customer' | 'payment'
  payload: { name_en?: string; name_ur?: string; phone?: string; customer_id?: number; customer_action?: string; amount?: number; note?: string }
  status: 'pending' | 'applied' | 'rejected'
  error: string
  created_at: string
}
