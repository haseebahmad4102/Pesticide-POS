// The phone web app: a static site (for GitHub Pages) that talks only to Supabase.
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

function csp(): Plugin {
  return {
    name: 'mobile-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content:
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://*.supabase.co",
        },
        injectTo: 'head-prepend',
      },
    ],
  }
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react(), csp()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5174, strictPort: true, host: '127.0.0.1' },
})
