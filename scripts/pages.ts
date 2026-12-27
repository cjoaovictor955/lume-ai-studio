import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { version } from '../src/platform/updates.ts'
import { webPolicy } from './policy.ts'
import { pagesTarget, planAssets } from './pageAssets.ts'

const root=resolve(import.meta.dirname,'..')
const docs=pagesTarget(root,version)
const cache=join(root,'.cache')
await mkdir(cache,{recursive:true})
const stage=await mkdtemp(join(cache,'pages-'))
try {
  await build({root,mode:'pages',base:'./',build:{outDir:stage,assetsDir:'assets'}})
  const html = await readFile(join(stage,'index.html'),'utf8')
  if(!html.includes('<head>')) throw Error('Missing HTML head')
  const meta = '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + webPolicy + '">'
  await writeFile(join(stage,'index.html'),html.replace('<head>', '<head>\n    ' + meta))
  await writeFile(join(stage,'.nojekyll'), '\n')
  await writeFile(join(stage,'version.json'), JSON.stringify({version})+'\n')
  const notices = await readFile(join(root,'native/THIRD_PARTY.txt'),'utf8')
  await appendFile(join(stage,'licenses.txt'), '\n' + notices)

  const assets=(await readdir(join(stage,'assets'))).map(name=>'assets/'+name)
  const finish=planAssets(docs,assets)
  await mkdir(docs,{recursive:true})
  // Install scripts and styles before switching the entry point.
  await cp(join(stage,'assets'),join(docs,'assets'),{recursive:true})
  for (const name of await readdir(stage)) {
    if (name!=='assets') await cp(join(stage,name),join(docs,name),{recursive:true})
  }
  finish()
  console.log('Lume '+version+' → '+docs)
} finally {
  await rm(stage,{recursive:true,force:true})
}
