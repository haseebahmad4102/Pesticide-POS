import { createContext, useContext } from 'react'
import type { Key, Lang } from './strings'
import type { Action, Customer, Shop } from './cloud'
import { rupees } from '../../src/lib/format'

export interface Data {
  shop: Shop | null
  customers: Customer[]
  actions: Action[]
}

export interface AppState {
  lang: Lang
  t: (key: Key, x?: string) => string
  errorText: (e: unknown) => string
  data: Data
  reload: () => Promise<void>
}

export const Ctx = createContext<AppState>(null!)
export const useApp = () => useContext(Ctx)

export function useMoney() {
  const { data } = useApp()
  return (paisa: number) => `${data.shop?.currency ?? 'Rs'} ${rupees(paisa)}`
}

export const pick = (lang: Lang, en?: string, ur?: string) => (lang === 'ur' ? ur || en : en || ur) ?? ''
