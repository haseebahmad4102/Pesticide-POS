// Runs the C++ backend as a child process and speaks its JSON-lines protocol.
// Shared by the Electron main process and the Vite development server.
const { spawn } = require('node:child_process')
const fs = require('node:fs')

function startBackend(exePath, dataDir) {
  const pending = new Map()
  let child = null
  let buffer = ''
  let nextId = 0
  let stopped = false

  const unavailable = (id) => ({ id, ok: false, error: { code: 'backend_unavailable', detail: '' } })

  function failAll() {
    for (const [id, resolve] of pending) resolve(unavailable(id))
    pending.clear()
    child = null
  }

  // Started on demand, so a crashed service is restarted by the next request.
  function ensure() {
    if (child || stopped) return child
    if (!fs.existsSync(exePath)) return null
    buffer = ''
    child = spawn(exePath, ['--data', dataDir], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        let reply
        try {
          reply = JSON.parse(line)
        } catch {
          continue
        }
        const resolve = pending.get(reply.id)
        if (resolve) {
          pending.delete(reply.id)
          resolve(reply)
        }
      }
    })
    child.stderr.on('data', (d) => console.error('[backend]', String(d)))
    child.stdin.on('error', () => {})
    child.on('error', failAll)
    child.on('exit', failAll)
    return child
  }

  ensure()

  function send(request) {
    const id = ++nextId
    const process_ = ensure()
    if (!process_) return Promise.resolve(unavailable(id))
    return new Promise((resolve) => {
      pending.set(id, resolve)
      process_.stdin.write(JSON.stringify({ id, ...request }) + '\n')
    })
  }

  return {
    // Requests from the user interface. It cannot set the "internal" flag.
    call: (method, params = {}, token = '') => send({ method, params, token }),
    // Requests made by the desktop process itself (cloud sync).
    callInternal: (method, params = {}) => send({ method, params, internal: true }),
    // Closing stdin lets the service finish its current request and exit cleanly.
    stop() {
      stopped = true
      child?.stdin.end()
    },
  }
}

module.exports = { startBackend }
