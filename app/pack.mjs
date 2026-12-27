import { build } from 'vite'
import { policy as basePolicy } from '../scripts/policy.ts'
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const dir = resolve('.cache/app/web')
await mkdir(dir,{recursive:true})
await build({mode:'pages',base:'./',build:{outDir:dir,emptyOutDir:true,assetsDir:'.'}})
const policy = basePolicy.replace('connect-src ', 'connect-src blob: https://api.github.com https://www.googleapis.com https://oauth2.googleapis.com ')
await writeFile(dir+'/download.js',await readFile('app/download.js'))
if (!policy?.startsWith("default-src 'self'")) throw Error('Missing CSP')
const html = await readFile(dir+'/index.html','utf8')
await writeFile(dir+'/index.html',html.replace('</head>', '<script defer src="./download.js"></script></head>').replace('<head>',`<head>
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="${policy}">`))
const notices = await Promise.all(['LICENSE','app/windows/WebView2-LICENSE.txt','app/windows/WebView2-NOTICE.txt','app/windows/THIRD_PARTY.txt','native/THIRD_PARTY.txt',dir+'/licenses.txt'].map(path=>readFile(path,'utf8')))
await writeFile(dir+'/licenses.txt',notices.join('\n\n'))
const names = (await readdir(dir)).sort()
const entries = names.map(n=>{
  if(!/^[a-zA-Z0-9_.-]{1,160}\.(js|css|wasm|woff2|txt|html|svg)$/.test(n)) throw Error(n)
  return '    (b"'+n+'", include_bytes!("web/'+n+'")),'
})
await writeFile('.cache/app/index.rs','static ASSETS: &[(&[u8], &[u8])] = &[\n'+entries.join('\n')+'\n];\n')
