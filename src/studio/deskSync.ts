import {hash} from '../account/syncHistory.ts'
import {logic} from '../platform/logic.ts'
import {t} from '../ui/i18n.ts'
import {decodeDesks,portableDesk,projectId,type DeskBundle,type DeskEntry} from './deskCodec.ts'
import {deskBusy,deskChanged,deskDatabase,type Desk} from './desks.ts'

export type {DeskBundle}
type Copy={revision:string,data:Desk}
type Local={revision:string,data:Desk,base?:string,stamp?:string,copies:Copy[]}
type Change={current?:Local,replace?:Desk,metadata?:{base?:string,copies:Copy[]}}
const metadataKey=(key:string)=>['drive',key]

function address(key:string):{suffix:string,mode:DeskEntry['mode'],project:string}|undefined{
  if(!key.startsWith('['))return
  let parts:unknown
  try{parts=JSON.parse(key)}catch{return}
  if(!Array.isArray(parts)||parts.length!==3||key!==JSON.stringify(parts))return
  const [suffix,mode,project]=parts
  if(typeof suffix==='string'&&(mode==='work'||mode==='code')&&typeof project==='string')
    return {suffix,mode,project}
}

function stale(){
  return Error(t('Work ou Code mudou. Sincronize novamente.','Work or Code changed. Sync again.',
    'Work o Code cambió. Vuelve a sincronizar.'))
}

// Read only keys from other accounts. Old clients still read and write the
// same draft and report rows. Their edits invalidate the revision below.
async function snapshot(suffix:string,only?:string){
  const db=await deskDatabase()
  try{
    return await new Promise<Map<string,Local>>((ok,fail)=>{
      const locals=new Map<string,Local>()
      const tx=db.transaction(['desks','reports'])
      const drafts=tx.objectStore('desks'),reports=tx.objectStore('reports')
      tx.onabort=()=>fail(tx.error??stale())
      tx.oncomplete=()=>ok(locals)
      function read(key:string){
        const draft=drafts.get(key),history=reports.get(key)
        const meta=drafts.get(metadataKey(key)),copies=reports.get(metadataKey(key))
        copies.onsuccess=()=>{
          if(!draft.result)return
          const {data,revision}=draft.result
          data.history=history.result??[]
          locals.set(key,{revision,data,stamp:meta.result?.revision,base:meta.result?.base,copies:copies.result??[]})
        }
      }
      if(only)read(only)
      else{
        const keys=drafts.getAllKeys()
        keys.onsuccess=()=>{
          for(const key of keys.result)if(typeof key==='string'&&address(key)?.suffix===suffix)read(key)
        }
      }
    })
  }finally{db.close()}
}

// Keep hashing and Drive I/O outside IndexedDB. Recheck both the local writer
// revision and the previous sync stamp inside the same transaction as writes.
async function apply(changes:Map<string,Change>,commit:boolean,restore=false){
  if(!changes.size)return
  const db=await deskDatabase()
  try{
    await new Promise<void>((ok,fail)=>{
      const tx=db.transaction(['desks','reports'],commit?'readwrite':'readonly')
      const drafts=tx.objectStore('desks'),reports=tx.objectStore('reports')
      tx.onabort=()=>fail(tx.error??stale())
      tx.oncomplete=()=>ok()
      for(const [key,{current,replace,metadata}] of changes){
        const draft=drafts.get(key),meta=drafts.get(metadataKey(key))
        meta.onsuccess=()=>{
          if(draft.result?.revision!==current?.revision||meta.result?.revision!==current?.stamp||
            (replace&&!restore&&deskBusy(key))){tx.abort();return}
          if(!commit)return
          if(replace){
            const {history,...data}=replace
            drafts.put({key,revision:crypto.randomUUID(),data})
            reports.put(history,key)
          }
          if(metadata){
            drafts.put({key:metadataKey(key),revision:crypto.randomUUID(),base:metadata.base})
            reports.put(metadata.copies,metadataKey(key))
          }
        }
      }
    })
  }finally{db.close()}
  if(commit&&!restore&&typeof window!=='undefined'){
    for(const [key,change] of changes)if(change.replace)
      window.dispatchEvent(new CustomEvent('lume-desk-import',{detail:key}))
  }
}

function same(a:string[],b:string[]){
  return a.length===b.length&&a.every((id,i)=>id===b[i])
}
async function version(data:Desk):Promise<Copy>{
  return {revision:await hash(JSON.stringify(data)),data}
}
async function checkedCopies(copies:Copy[]){
  return Promise.all(copies.map(async copy=>{
    const safe=await version(portableDesk(copy.data))
    if(safe.revision!==copy.revision)throw Error(t('Cópia de projeto inválida.',
      'Invalid project copy.','Copia de proyecto no válida.'))
    return safe
  }))
}

export async function deskPlan(suffix:string,remote?:unknown,importLocal=false){
  const incoming=new Map(decodeDesks(remote).map(item=>[JSON.stringify([suffix,item.mode,item.project]),item]))
  const local=await snapshot(suffix)
  const changes=new Map<string,Change>()
  const entries:DeskEntry[]=[]
  let changed=false,imports=0,copies=0,pending=false
  for(const key of Array.from(new Set([...local.keys(),...incoming.keys()])).sort()){
    const current=local.get(key),other=incoming.get(key)
    const here=current?[await version(portableDesk(current.data)),...await checkedCopies(current.copies)]:[]
    const there=await Promise.all((other?.versions??[]).map(version))
    const a=here.map(v=>v.revision),b=there.map(v=>v.revision)
    const lookup=new Map([...here,...there].map(v=>[v.revision,v]))
    const merged=logic().merge_desk(importLocal?'':current?.base??'',a,b)
    const versions=merged.map(id=>lookup.get(id)!)
    const {mode,project}=address(key)!
    entries.push({mode,project:projectId(project),versions:versions.map(v=>v.data)})
    changed||=!same(b,merged)
    const base=importLocal?current?.base:merged[0]
    const change:Change={current}
    if(!same(a,merged)){
      if(a[0]!==merged[0]&&deskBusy(key)&&!importLocal){
        // Keep this remote head on Drive and retry it after the run. Do
        // not block updates to other desks, or acknowledge this one yet.
        pending=true
        continue
      }
      imports++
      const known=new Set(a)
      copies+=merged.slice(1).filter(id=>!known.has(id)).length
      if(a[0]!==merged[0])change.replace=versions[0].data
    }
    if(current?.base!==base||!same(a,merged))change.metadata={base,copies:versions.slice(1)}
    changes.set(key,change)
  }
  const data:DeskBundle={version:1,entries}
  return {data,changed,imports,copies,pending,verify:()=>apply(changes,false),commit:()=>apply(changes,true)}
}

export async function deskCopies(key:string):Promise<Copy[]>{
  const db=await deskDatabase()
  try{
    const saved=await new Promise<Copy[]>((ok,fail)=>{
      const tx=db.transaction('reports')
      const copies=tx.objectStore('reports').get(metadataKey(key))
      tx.onabort=()=>fail(tx.error)
      tx.oncomplete=()=>ok(copies.result??[])
    })
    return checkedCopies(saved)
  }finally{db.close()}
}

export async function restoreDeskCopy(key:string,revision:string,expected:string|undefined){
  const target=address(key)
  if(!target)throw stale()
  const current=(await snapshot(target.suffix,key)).get(key)
  if(!current||current.revision!==expected)throw stale()
  const saved=await checkedCopies(current.copies)
  const selected=saved.find(copy=>copy.revision===revision)
  if(!selected)throw stale()
  const previous=await version(portableDesk(current.data))
  const copies=saved.filter(copy=>copy.revision!==revision&&copy.revision!==previous.revision)
  if(previous.revision!==revision)copies.push(previous)
  await apply(new Map([[key,{current,replace:selected.data,metadata:{base:current.base,copies}}]]),true,true)
  deskChanged(key)
}
