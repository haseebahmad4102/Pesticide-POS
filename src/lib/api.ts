// Bridge to the C++ backend: Electron IPC in the desktop app, /rpc during browser development.

export interface RpcReply {
  ok: boolean
  result?: any
  error?: { code: string; detail: string }
}

export interface PrintOptions {
  kind: 'a4' | 'receipt' | 'labels'
  printer?: string
  widthMm?: number
}

export interface DesktopBridge {
  call(method: string, params: unknown, token: string): Promise<RpcReply>
  print(html: string, options: PrintOptions): Promise<RpcReply>
  savePdf(html: string, options: PrintOptions & { name: string }): Promise<RpcReply>
  printRaster(html: string, options: { widthMm: number; token: string; drawer: boolean }): Promise<RpcReply>
  listPrinters(): Promise<{ name: string; displayName: string }[]>
  chooseSaveFile(defaultName: string): Promise<string | null>
  chooseOpenFile(): Promise<string | null>
  cloud(action: 'status' | 'sync' | 'connect' | 'disconnect', token: string, details?: object): Promise<RpcReply>
  cloudBackup(action: 'state' | 'backup' | 'list' | 'restore', token: string, name?: string): Promise<RpcReply>
}

declare global {
  interface Window {
    pos?: DesktopBridge
  }
}

export const isDesktop = () => !!window.pos

export class ApiError extends Error {
  constructor(
    public code: string,
    public detail: string,
  ) {
    super(code)
  }
}

let token = ''
let onSignedOut: () => void = () => {}

export const setToken = (t: string) => (token = t)
export const getToken = () => token
export const setSignedOutHandler = (fn: () => void) => (onSignedOut = fn)

export async function call<T = any>(method: string, params: object = {}): Promise<T> {
  let reply: RpcReply
  try {
    if (window.pos) {
      reply = await window.pos.call(method, params, token)
    } else {
      const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params, token }),
      })
      reply = await res.json()
    }
  } catch {
    throw new ApiError('backend_unavailable', '')
  }
  return unwrap<T>(reply)
}

function unwrap<T>(reply: RpcReply): T {
  if (!reply.ok) {
    const e = reply.error ?? { code: 'internal', detail: '' }
    if (e.code === 'not_signed_in') onSignedOut()
    throw new ApiError(e.code, e.detail)
  }
  return reply.result as T
}

export interface CloudStatus {
  connected: boolean
  url: string
  key: string
  email: string
  lastSync: string | null
  lastError: { code: string; detail: string } | null
}

// Mobile app sync lives in the desktop process, not in the C++ service.
export async function cloudCall(action: 'status' | 'sync' | 'connect' | 'disconnect', details?: object) {
  return unwrap<CloudStatus>(await window.pos!.cloud(action, token, details))
}

export interface CloudBackupFile {
  name: string
  size: number
  updated: string
}

export async function cloudBackup<T>(action: 'state' | 'backup' | 'list' | 'restore', name?: string) {
  return unwrap<T>(await window.pos!.cloudBackup(action, token, name))
}
