import { appendFile, readFile, writeFile } from 'node:fs/promises'

// Only the static build needs direct connections to the official provider origins.
const path = new URL('../docs/index.html', import.meta.url)
const html = await readFile(path, 'utf8')
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src https://api.openai.com https://api.groq.com https://openrouter.ai https://api.deepseek.com https://api.anthropic.com https://generativelanguage.googleapis.com 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'"
const meta = '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + policy + '">'
await writeFile(path, html.replace('<head>', '<head>\n    ' + meta))
await writeFile(new URL('../docs/.nojekyll', import.meta.url), '\n')
const notices = await readFile(new URL('../native/THIRD_PARTY.txt',import.meta.url),'utf8')
await appendFile(new URL('../docs/licenses.txt',import.meta.url), '\n' + notices)
