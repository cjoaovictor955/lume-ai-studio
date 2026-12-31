import {hash} from '../account/syncHistory.ts'
import {logic} from '../platform/logic.ts'
import {t} from '../ui/i18n.ts'
import {decodeDesks,portableDesk,projectId,type DeskBundle} from './deskCodec.ts'
import {deskBusy,deskChanged,deskDatabase,putDesk,type Desk} from './desks.ts'

export type {DeskBundle}
type Copy={revision:string,data:Desk}
type Local={revision:string,data:Desk,base?:string,stamp?:string,copies:Copy[]}
type Change={current?:Local,replace?:Desk,metadata?:{base?:string,copies:Copy[]}}
const metadataKey=(key:string)=>['drive',key]

type Plan={data:DeskBundle,changed:boolean,imports:number,copies:number,pending:boolean,changes:Map<string,Change>}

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
          for(const key of logic().desk_keys(keys.result,suffix))read(key)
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
          if(replace)putDesk(tx,key,replace,crypto.randomUUID(),true)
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

async function version(data:Desk):Promise<Copy>{
  return {revision:await hash(JSON.stringify(data)),data}
}
const localVersion=(data:Desk)=>version(portableDesk(data))
async function checkedCopies(copies:Copy[]){
  return Promise.all(copies.map(async copy=>{
    const safe=await localVersion(copy.data)
    if(safe.revision!==copy.revision)throw Error(t('Cópia de projeto inválida.',
      'Invalid project copy.','Copia de proyecto no válida.'))
    return safe
  }))
}

const io={
  deskBusy,projectId,localVersion,checkedCopies,versions:(items:Desk[])=>Promise.all(items.map(version)),
  limitError:(limit:number)=>Error(t(
    `Work e Code não sincronizaram. O limite é de ${limit} espaços por conta e ${limit} versões por espaço. Os dados locais foram preservados.`,
    `Work and Code did not sync. The limit is ${limit} workspaces per account and ${limit} versions per workspace. Local data was preserved.`,
    `Work y Code no se sincronizaron. El límite es de ${limit} espacios por cuenta y ${limit} versiones por espacio. Se conservaron los datos locales.`))
}

export async function deskPlan(suffix:string,remote?:unknown,importLocal=false){
  const incoming=decodeDesks(remote)
  const local=await snapshot(suffix)
  const {changes,...plan}:Plan=await logic().desk_sync_plan(suffix,local,incoming,importLocal,io)
  return {...plan,verify:()=>apply(changes,false),commit:()=>apply(changes,true)}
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
  const suffix:string|undefined=logic().desk_suffix(key,true)
  if(suffix===undefined)throw stale()
  const current=(await snapshot(suffix,key)).get(key)
  const changes:Map<string,Change>|undefined=await logic().desk_restore_plan(key,current,revision,expected,io)
  if(!changes)throw stale()
  await apply(changes,true,true)
  deskChanged(key)
}
