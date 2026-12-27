import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join,dirname} from 'node:path'

const key=/gsk_[a-zA-Z0-9]{25,}|github_pat_[a-zA-Z0-9_]{40,}|sk-[a-zA-Z0-9_-]{32,}/

// usvg 0.49.0 packs all 2,294 bytes of ATTRIBUTES in a single string. The
// suffix of "mask-size" followed by other attributes looks like a key. Recover
// the field boundaries only for the exact, NUL-terminated upstream table.
function attributes(){
  const metadata=execFileSync(process.env.CARGO||'cargo',['metadata','--locked','--offline',
    '--format-version','1','--filter-platform','x86_64-pc-windows-msvc',
    '--manifest-path',join(import.meta.dirname,'Cargo.toml')],{encoding:'utf8',maxBuffer:32*1024*1024})
  const pkg=JSON.parse(metadata).packages.find(p=>p.name==='usvg' && p.version==='0.49.0')
  if(!pkg)throw Error('Unexpected usvg version. Inspect the asset table.')
  const source=readFileSync(join(dirname(pkg.manifest_path),'src/parser/svgtree/names.rs'),'utf8')
  const names=[...source.matchAll(/\("([^"]+)", AId::/g)].map(match=>match[1])
  if(createHash('sha256').update(names.join('')).digest('hex')!=='9ee8bdb8e89348ba838805cffa821cf3e2adb8fc64a1ce128a95eb168d5017db')
    throw Error('Unexpected usvg attributes. Inspect the asset table.')
  return names
}

export function hasCredential(data,windows=false){
  const raw=data.toString('latin1')
  if(!key.test(raw))return false
  if(!windows || !raw.includes('alignment-baselinefxtargetYclip-pathlengthAdjustmask-size'))return true
  const names=attributes()
  return key.test(raw.replaceAll(names.join('')+'\0',names.join('\0')+'\0'))
}
