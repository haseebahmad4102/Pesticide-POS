// Electron main process: window, backend process, printing, PDF and file dialogs.
const { app, BrowserWindow, ipcMain, dialog, Menu, session, safeStorage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { startBackend } = require('./backend.cjs')
const { createCloud } = require('./cloud.cjs')

const devUrl = !app.isPackaged ? process.env.POS_DEV_URL : undefined
const root = path.join(__dirname, '..')
const backendExe = app.isPackaged
  ? path.join(process.resourcesPath, 'backend', 'pos-backend.exe')
  : path.join(root, 'backend', 'build', 'pos-backend.exe')
const fontPath = () => {
  const built = path.join(root, 'dist', 'fonts', 'JameelNooriNastaleeq.ttf')
  return fs.existsSync(built) ? built : path.join(root, 'public', 'fonts', 'JameelNooriNastaleeq.ttf')
}

let backend = null
let mainWindow = null
let cloud = null

// The cloud sign-in token is stored encrypted with the Windows user's own key.
const secret = {
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64')),
}

if (process.env.POS_DATA_DIR) app.setPath('userData', path.resolve(process.env.POS_DATA_DIR))
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

// Only our own page may use the bridge.
function trusted(event) {
  const url = event.senderFrame?.url ?? ''
  if (event.sender !== mainWindow?.webContents) return false
  return devUrl ? url.startsWith(devUrl) : url.startsWith(pathToFileURL(path.join(root, 'dist')).href)
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('untrusted sender')
    return fn(...args)
  })
}

const ok = (result = {}) => ({ ok: true, result })
const failed = (code, detail = '') => ({ ok: false, error: { code, detail: String(detail) } })

// Loads generated document HTML into a hidden window, runs `use`, then cleans up.
async function withDocument(html, windowOptions, use) {
  const folder = fs.mkdtempSync(path.join(app.getPath('temp'), 'pos-doc-'))
  const file = path.join(folder, 'document.html')
  fs.writeFileSync(file, String(html).replace(/FONT_URL/g, pathToFileURL(fontPath()).href), 'utf8')
  const win = new BrowserWindow({
    show: false,
    ...windowOptions,
    webPreferences: { sandbox: true, contextIsolation: true, ...(windowOptions.webPreferences ?? {}) },
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    await win.loadFile(file)
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    return await use(win)
  } finally {
    win.destroy()
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

// Height of the rendered content in CSS pixels.
const contentHeight = (win) => win.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)')

const receiptDots = (widthMm) => (Number(widthMm) === 58 ? 384 : 576)

// Draws a receipt off screen as an image exactly as wide as the printer's dot line.
function renderReceipt(html, widthMm) {
  const dots = receiptDots(widthMm)
  const windowOptions = { width: dots, height: 600, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true } }
  return withDocument(html, windowOptions, async (win) => {
    win.setContentSize(dots, Math.min(8000, Math.max(100, await contentHeight(win))))
    await new Promise((r) => setTimeout(r, 250))
    const image = await win.webContents.capturePage()
    // Display scaling can enlarge the capture; bring it back to printer dots.
    return image.getSize().width === dots ? image : image.resize({ width: dots, quality: 'best' })
  })
}

function sendToDriver(win, printer, extra) {
  const settings = { silent: !!printer, printBackground: true, ...(printer ? { deviceName: printer } : {}), ...extra }
  return new Promise((resolve) => {
    win.webContents.print(settings, (success, reason) =>
      resolve(success || /cancel/i.test(reason) ? ok() : failed('printer_error', reason)),
    )
  })
}

// Windows driver printing of a receipt: the image is placed on a page the size of the roll.
async function printReceiptImage(html, options) {
  const image = await renderReceipt(html, options.widthMm)
  const { width, height } = image.getSize()
  const paperMm = Number(options.widthMm) === 58 ? 48 : 72
  const heightMm = Math.max(30, Math.ceil((height / width) * paperMm) + 6)
  const page = `<!doctype html><style>@page{size:${paperMm}mm ${heightMm}mm;margin:0}body{margin:0}img{width:${paperMm}mm;display:block}</style><img src="${image.toDataURL()}">`
  return withDocument(page, { width: 400, height: 600 }, (win) =>
    sendToDriver(win, options.printer, {
      margins: { marginType: 'none' },
      pageSize: { width: paperMm * 1000, height: heightMm * 1000 },
    }),
  )
}

function registerIpc() {
  handle('pos:call', (method, params, token) => backend.call(String(method), params ?? {}, String(token ?? '')))

  handle('pos:listPrinters', async () =>
    (await mainWindow.webContents.getPrintersAsync()).map((p) => ({ name: p.name, displayName: p.displayName || p.name })),
  )

  handle('pos:print', (html, options) => {
    const job =
      options.kind === 'receipt'
        ? printReceiptImage(html, options)
        : withDocument(html, { width: 900, height: 1000 }, (win) =>
            sendToDriver(win, options.printer, options.kind === 'a4' ? { pageSize: 'A4' } : {}),
          )
    return job.catch((e) => failed('printer_error', e.message))
  })

  handle('pos:savePdf', async (html, options) => {
    const name = String(options.name || 'document').replace(/[\\/:*?"<>|]/g, '-')
    const target = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), `${name}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (target.canceled || !target.filePath) return ok()
    return withDocument(html, { width: 900, height: 1200 }, async (win) => {
      const settings = options.kind === 'labels' ? { preferCSSPageSize: true } : { pageSize: 'A4', preferCSSPageSize: true }
      fs.writeFileSync(target.filePath, await win.webContents.printToPDF({ printBackground: true, ...settings }))
      return ok({ path: target.filePath })
    }).catch((e) => failed('internal', e.message))
  })

  // ESC/POS: render the receipt to pixels, then let the C++ backend send it to the printer.
  handle('pos:printRaster', (html, options) =>
    renderReceipt(html, options.widthMm)
      .then((image) => {
        const size = image.getSize()
        return backend.call(
          'printing.raster',
          { width: size.width, height: size.height, bgra: image.toBitmap().toString('base64'), drawer: !!options.drawer },
          String(options.token ?? ''),
        )
      })
      .catch((e) => failed('printer_error', e.message)),
  )

  // Mobile app (cloud sync): only an administrator may see or change it.
  handle('pos:cloud', async (action, token, details) => {
    const me = await backend.call('auth.me', {}, String(token ?? ''))
    if (!me.ok) return me
    if (!me.result.permissions.includes('settings') || me.result.must_change_password) return failed('forbidden')
    try {
      if (action === 'status') return ok(cloud.status())
      if (action === 'sync') return ok(await cloud.sync())
      if (action === 'disconnect') return ok(await cloud.disconnect())
      if (action === 'connect') {
        if (!safeStorage.isEncryptionAvailable()) return failed('internal', 'encryption is not available')
        return ok(await cloud.connect(details ?? {}))
      }
      return failed('unknown_method')
    } catch (e) {
      return failed(e.code ?? 'internal', e.detail ?? e.message)
    }
  })

  // Cloud copies of the database. "backup" and "restore" use the same permissions as the file versions.
  handle('pos:cloudBackup', async (action, token, name) => {
    token = String(token ?? '')
    const me = await backend.call('auth.me', {}, token)
    if (!me.ok) return me
    const needed = action === 'list' || action === 'restore' ? 'restore' : 'backup'
    if (!me.result.permissions.includes(needed) || me.result.must_change_password) return failed('forbidden')
    let folder = null
    try {
      if (action === 'state') {
        const { connected, lastBackup } = cloud.status()
        return ok({ connected, lastBackup })
      }
      if (action === 'list') return ok(await cloud.listBackups())
      folder = fs.mkdtempSync(path.join(app.getPath('temp'), 'pos-backup-'))
      const file = path.join(folder, 'backup.db')
      if (action === 'backup') {
        const made = await backend.call('system.backup', { path: file }, token)
        return made.ok ? ok(await cloud.uploadBackup(file)) : made
      }
      if (action === 'restore') {
        await cloud.downloadBackup(String(name), file)
        const restored = await backend.call('system.restore', { path: file }, token)
        if (restored.ok) cloud.sync()
        return restored
      }
      return failed('unknown_method')
    } catch (e) {
      return failed(e.code ?? 'internal', e.detail ?? e.message)
    } finally {
      // The temporary file holds the whole database: always remove it.
      if (folder) fs.rmSync(folder, { recursive: true, force: true })
    }
  })

  const databaseFilter = [{ name: 'POS backup', extensions: ['db'] }]
  handle('pos:chooseSaveFile', async (name) => {
    const r = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), path.basename(String(name))),
      filters: databaseFilter,
    })
    return r.canceled ? null : r.filePath
  })
  handle('pos:chooseOpenFile', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: databaseFilter })
    return r.canceled ? null : r.filePaths[0]
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Pesticide POS',
    backgroundColor: '#064e3b',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize()
    mainWindow.show()
  })
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  if (devUrl) mainWindow.loadURL(devUrl)
  else mainWindow.loadFile(path.join(root, 'dist', 'index.html'))
  mainWindow.on('closed', () => (mainWindow = null))
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  // Only desktop notifications are needed (stock alerts).
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'notifications'))
  app.setAppUserModelId('pk.pesticidepos.desktop')
  backend = startBackend(backendExe, path.join(app.getPath('userData'), 'data'))
  cloud = createCloud({ backend, secret, file: path.join(app.getPath('userData'), 'cloud.json') })
  registerIpc()
  createWindow()
  cloud.start()
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  cloud?.stop()
  backend?.stop()
})
