// Sends generated HTML to a printer or PDF. In a plain browser (development) it opens
// the system print dialog through a hidden frame.
import { getToken, ApiError, type PrintOptions, type RpcReply } from '../lib/api'
import type { Settings } from '../context'
import { receipt } from './documents'

const check = (reply: RpcReply) => {
  if (!reply.ok) throw new ApiError(reply.error?.code ?? 'internal', reply.error?.detail ?? '')
}

function browserPrint(html: string) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  frame.srcdoc = html.replace(/FONT_URL/g, new URL('/fonts/JameelNooriNastaleeq.ttf', location.href).href)
  frame.onload = async () => {
    await frame.contentDocument?.fonts.ready
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60000)
  }
  document.body.appendChild(frame)
}

export async function printDocument(html: string, options: PrintOptions) {
  if (!window.pos) return browserPrint(html)
  check(await window.pos.print(html, options))
}

export async function savePdf(html: string, name: string, kind: PrintOptions['kind'] = 'a4') {
  if (!window.pos) return browserPrint(html)
  check(await window.pos.savePdf(html, { kind, name }))
}

export const printA4 = (html: string, s: Settings) => printDocument(html, { kind: 'a4', printer: s.a4_printer })

export async function printReceipt(sale: any, s: Settings, drawer = false) {
  const html = receipt(sale, s)
  const widthMm = Number(s.receipt_width_mm) || 80
  if (window.pos && s.printer_mode !== 'system') {
    check(await window.pos.printRaster(html, { widthMm, token: getToken(), drawer }))
  } else {
    await printDocument(html, { kind: 'receipt', widthMm, printer: s.receipt_printer })
  }
}
