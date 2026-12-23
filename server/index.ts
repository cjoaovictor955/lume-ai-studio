import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { createApi } from './api.ts'

const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || (dev ? 5173 : 4317))
const dist = new URL('../dist/', import.meta.url)
const api = createApi()
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png',
}
const server = createServer({ requestTimeout: 45_000, headersTimeout: 12_000 }, async (req, res) => {
  if (!['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host ?? '')) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  if (req.url?.startsWith('/api/')) return api(req, res)
  if (vite) return vite.middlewares(req, res)
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
  const name = req.url?.split('?')[0] ?? ''
  if (!/^\/(?:index\.html|lume\.svg|assets\/[\w.-]+)?$/.test(name) || req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(404).end()
    return
  }
  try {
    const path = name.slice(1) || 'index.html'
    const file = await readFile(new URL(path, dist))
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream')
    res.setHeader('Cache-Control', path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
    res.end(file)
  } catch {
    res.writeHead(404).end('Execute npm run build para gerar o site.')
  }
})
const vite = dev ? await (await import('vite')).createServer({
  server: { middlewareMode: true, hmr: { server }, cors: false },
}) : undefined
server.listen(port, '127.0.0.1', () => console.log('Lume em http://127.0.0.1:' + port))
function shutdown() {
  void vite?.close()
  server.close()
  server.closeAllConnections()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
