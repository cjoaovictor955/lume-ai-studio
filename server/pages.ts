import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { version } from '../src/updates.ts'

// Custom endpoints use HTTPS or loopback. Each adapter binds its own credentials.
const path = new URL('../docs/index.html', import.meta.url)
const html = await readFile(path, 'utf8')
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'"
// Only the hosted page loads Google Identity Services. Native builds read the base policy above.
const webPolicy = policy.replace("script-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client")
  .replace("style-src 'self'", "frame-src https://accounts.google.com/gsi/; style-src 'self' https://accounts.google.com/gsi/style")
const meta = '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + webPolicy + '">'
await writeFile(path, html.replace('<head>', '<head>\n    ' + meta))
await writeFile(new URL('../docs/.nojekyll', import.meta.url), '\n')
await writeFile(new URL('../docs/version.json', import.meta.url), JSON.stringify({version})+'\n')
const notices = await readFile(new URL('../native/THIRD_PARTY.txt',import.meta.url),'utf8')
await appendFile(new URL('../docs/licenses.txt',import.meta.url), '\n' + notices)
