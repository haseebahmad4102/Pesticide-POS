import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)

// Development only: lets the UI run in an ordinary browser by forwarding /rpc to the
// C++ backend. The packaged application uses Electron IPC and opens no network port.
function devBackend(): Plugin {
  return {
    name: 'pos-dev-backend',
    apply: 'serve',
    configureServer(server) {
      const { startBackend } = require('./electron/backend.cjs')
      const exe = path.resolve(__dirname, 'backend/build/pos-backend.exe')
      const data = process.env.POS_DATA_DIR || path.resolve(__dirname, 'dev-data')
      const backend = startBackend(exe, data)
      server.httpServer?.on('close', () => backend.stop())
      server.middlewares.use('/rpc', (req, res) => {
        // Requiring JSON forces a CORS preflight, so other web pages cannot post here.
        if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
          res.statusCode = 405
          return res.end()
        }
        let body = ''
        req.setEncoding('utf8')
        req.on('data', (c) => (body += c))
        req.on('end', async () => {
          const { method, params, token } = JSON.parse(body)
          const reply = await backend.call(method, params, token)
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(reply))
        })
      })
    },
  }
}

// Strict content security policy for the packaged build.
function csp(): Plugin {
  return {
    name: 'pos-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content:
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'",
        },
        injectTo: 'head-prepend',
      },
    ],
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), devBackend(), csp()],
  server: { port: 5173, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/dev-data/**', '**/tools/**', '**/backend/**', '**/release/**'] } },
})
