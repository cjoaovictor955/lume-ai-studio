import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Inventory = {current:string[],previous:string[]}

export function pagesTarget(root:string,version:string) {
  if(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))return join(root,'docs')
  if(/^\d{1,5}\.\d{1,5}\.\d{1,5}-rc\.[1-9]\d{0,4}$/.test(version))return join(root,'.cache','preview-pages')
  throw Error('Invalid Pages version')
}

// The previous build may still be loading a lazy chunk in an open tab.
// Only retire files explicitly recorded by a past build. Early builds
// used flat URLs, newer ones live under assets/.
function checkAssets(names:unknown):asserts names is string[] {
  if (!Array.isArray(names) || !names.every(name=>typeof name==='string' &&
    /^(?:assets\/)?[\w.-]+-[\w-]{8}\.(js|css|woff2|wasm)$/.test(name))) {
    throw Error('Invalid Pages asset list')
  }
}

export function planAssets(docs:string, next:string[]) {
  checkAssets(next)
  if (!next.some(name=>/^(?:assets\/)?index-[\w-]{8}\.js$/.test(name))) throw Error('Missing Pages entry')
  for (const dir of [docs,join(docs,'assets')]) {
    const stat=lstatSync(dir,{throwIfNoEntry:false})
    if (stat && !stat.isDirectory()) throw Error('Unsafe Pages directory')
  }
  const path=join(docs,'assets.json')
  const inventory=lstatSync(path,{throwIfNoEntry:false})
  if (inventory && !inventory.isFile()) throw Error('Invalid Pages inventory')
  const before:Inventory=inventory ? JSON.parse(readFileSync(path,'utf8')) : {current:[],previous:[]}
  checkAssets(before.current)
  checkAssets(before.previous)
  const current=[...new Set(next)].sort()
  for (const name of current) {
    const target=lstatSync(join(docs,name),{throwIfNoEntry:false})
    if (target && !target.isFile()) throw Error('Invalid Pages resource: '+name)
  }
  const same=current.length===before.current.length && current.every((name,i)=>name===before.current[i])
  const previous=same ? before.previous : before.current
  const keep=new Set([...current,...previous])
  const retired=before.previous.filter(name=>!keep.has(name))
  return function finish() {
    for (const name of current) {
      if (!lstatSync(join(docs,name)).isFile()) throw Error('Missing Pages resource: '+name)
    }
    for (const name of retired) {
      const file=join(docs,name)
      if (lstatSync(file,{throwIfNoEntry:false})?.isFile()) unlinkSync(file)
    }
    writeFileSync(path,JSON.stringify({current,previous},null,2)+'\n')
  }
}
