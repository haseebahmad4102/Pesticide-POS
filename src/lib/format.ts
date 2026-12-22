// Money is stored in paisa; the UI edits rupees.
export const rupees = (paisa: number | null | undefined) =>
  ((paisa ?? 0) / 100).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const toPaisa = (text: string | number) => {
  const n = typeof text === 'number' ? text : parseFloat(String(text).replace(/,/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

export const fromPaisa = (paisa: number | null | undefined) => (paisa ? String(paisa / 100) : '')

export const num = (text: string) => {
  const n = parseFloat(text)
  return Number.isFinite(n) ? n : 0
}

export const qty = (n: number) => String(Math.round(n * 1000) / 1000)

export const isoDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const addDays = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return isoDate(d)
}

export function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    let s = String(v ?? '')
    // Stop spreadsheet programs from treating user text as a formula.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return `"${s.replace(/"/g, '""')}"`
  }
  const text = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
