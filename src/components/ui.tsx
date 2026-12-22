import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { useApp } from '../context'

const variants = {
  primary: 'bg-emerald-600 text-white hover:bg-emerald-700',
  secondary: 'bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  ghost: 'hover:bg-slate-200 dark:hover:bg-slate-800',
}

export function Button({
  variant = 'primary',
  small,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; small?: boolean }) {
  return <button type="button" className={`btn ${variants[variant]} ${small ? '!px-2.5 !py-1 text-sm' : ''} ${className}`} {...props} />
}

export function Field({ label, children, className = '' }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm text-slate-600 dark:text-slate-400">{label}</span>
      {children}
    </label>
  )
}

export function TextField({
  label,
  value,
  onChange,
  type = 'text',
  className,
  ...rest
}: {
  label: ReactNode
  value: string
  onChange: (v: string) => void
  type?: string
  className?: string
  placeholder?: string
  autoFocus?: boolean
  disabled?: boolean
  dir?: string
}) {
  return (
    <Field label={label} className={className}>
      <input
        className="input"
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        dir={type === 'text' ? 'auto' : 'ltr'}
        {...(type === 'number' ? { step: 'any', min: 0, onWheel: (e) => e.currentTarget.blur() } : {})}
        {...rest}
      />
    </Field>
  )
}

export function Modal({
  title,
  children,
  onClose,
  footer,
  wide,
}: {
  title: ReactNode
  children: ReactNode
  onClose: () => void
  footer?: ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className={`card flex max-h-[92vh] w-full flex-col ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button variant="ghost" small onClick={onClose} aria-label="close">
            ✕
          </Button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 px-5 py-3 dark:border-slate-800">{footer}</div>}
      </div>
    </div>
  )
}

export interface Column<T> {
  header: ReactNode
  cell: (row: T) => ReactNode
  end?: boolean // numeric columns align to the far side
}

// Long lists are shown a page at a time so large shops stay responsive.
const PAGE_SIZE = 100

export function Table<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowClass,
}: {
  columns: Column<T>[]
  rows: T[]
  rowKey?: (row: T, i: number) => string | number
  onRowClick?: (row: T) => void
  rowClass?: (row: T) => string
}) {
  const { t } = useApp()
  const [wanted, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const page = Math.min(wanted, pages - 1)
  const start = page * PAGE_SIZE
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
            {columns.map((c, i) => (
              <th key={i} className={`whitespace-nowrap px-3 py-2 font-semibold ${c.end ? 'text-end' : 'text-start'}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(start, start + PAGE_SIZE).map((row, i) => (
            <tr
              key={rowKey ? rowKey(row, start + i) : ((row as any).id ?? start + i)}
              onClick={onRowClick && (() => onRowClick(row))}
              className={`border-b border-slate-100 last:border-0 dark:border-slate-800 ${
                onRowClick ? 'cursor-pointer hover:bg-emerald-50 dark:hover:bg-slate-800' : ''
              } ${rowClass?.(row) ?? ''}`}
            >
              {columns.map((c, j) => (
                <td key={j} className={`px-3 py-2 ${c.end ? 'text-end tabular-nums' : 'text-start'}`}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-8 text-center text-slate-500">
                {t('no_data')}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 border-t border-slate-200 p-2 dark:border-slate-800">
          <Button small variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('previous')}
          </Button>
          <span className="ltr tabular-nums">
            {page + 1} / {pages}
          </span>
          <Button small variant="secondary" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            {t('next')}
          </Button>
        </div>
      )}
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, ReactNode][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
      {tabs.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          className={`-mb-px border-b-2 px-4 py-2 ${
            value === key ? 'border-emerald-600 font-semibold text-emerald-700 dark:text-emerald-400' : 'border-transparent'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function Page({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{title}</h1>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {children}
    </div>
  )
}

export function Badge({ tone, children }: { tone: 'red' | 'amber' | 'green' | 'slate'; children: ReactNode }) {
  const tones = {
    red: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
    green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
    slate: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  }
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>
}

// Loads data from the backend and reloads when `deps` change. Out-of-order replies are ignored.
export function useLoad<T>(loader: () => Promise<T>, initial: T, deps: unknown[] = []) {
  const { fail } = useApp()
  const [data, setData] = useState<T>(initial)
  const sequence = useRef(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const failRef = useRef(fail)
  failRef.current = fail

  const reload = useCallback(async () => {
    const mine = ++sequence.current
    try {
      const result = await loaderRef.current()
      if (mine === sequence.current) setData(result)
    } catch (e) {
      if (mine === sequence.current) failRef.current(e)
    }
  }, [])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps)
  return [data, reload] as const
}

// Runs an action once at a time (prevents double submission) and reports errors.
export function useAction() {
  const { fail } = useApp()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const run = useCallback(
    async (fn: () => Promise<void>) => {
      if (lock.current) return
      lock.current = true
      setBusy(true)
      try {
        await fn()
      } catch (e) {
        fail(e)
      } finally {
        lock.current = false
        setBusy(false)
      }
    },
    [fail],
  )
  return [busy, run] as const
}
