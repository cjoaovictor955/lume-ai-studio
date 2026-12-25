import type {Settings} from '../../shared/types.ts'
import type {Doc} from './extensions.ts'
import {restoreSettings} from '../chat/chat.ts'

export type Agent={
  id:string,name:string,description:string,settings:Settings,locked:boolean,
  automatic?:boolean,automate?:boolean,actionLimit?:number,roundLimit?:number,
  deep?:boolean,retrieve?:boolean,matchesOnly?:boolean,docs:Doc[],skills?:string[],plugins?:string[],starters?:string[]
}
export type Revision={archived:number,system:string}
export const historyLimit=10

export function agentSettings(a:Agent):Settings {
  return {...restoreSettings(a.settings),vcs:{id:a.id,name:a.name,locked:a.locked,automatic:a.automatic===true,retrieve:!!a.retrieve && !!a.docs.length}}
}

export function duplicateAgent(source:Agent,name:string):Agent {
  const settings=restoreSettings(source.settings)
  // A copy may point to the same immutable documents, never to the source's grants.
  delete settings.vcs
  delete settings.reuseCode
  return {
    id:crypto.randomUUID(),name,description:source.description,locked:source.locked,
    settings:{...settings,web:false,code:false,image:false},
    actionLimit:source.actionLimit,roundLimit:source.roundLimit,
    retrieve:source.retrieve,matchesOnly:source.matchesOnly,automatic:false,automate:false,deep:false,
    starters:source.starters?.slice(),docs:source.docs.map(({id,name,size})=>({id,name,size}))
  }
}
export function unusedDocs(previous:Doc[],remaining:Agent[]) {
  const keep=new Set(remaining.flatMap(a=>a.docs.map(d=>d.id)))
  return previous.filter(d=>!keep.has(d.id))
}

// Use a separate IndexedDB store so local revisions neither sync nor compete
// with the localStorage quota for the live profile. Read and write atomically.
async function history(suffix:string,id:string,edit?:{previous:string,current:string}|null):Promise<Revision[]> {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('lume.vcs-history.1'+suffix,1)
    open.onupgradeneeded=()=>open.result.createObjectStore('instructions')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  try {
    return await new Promise<Revision[]>((resolve,reject)=>{
      const tx=db.transaction('instructions',edit===undefined?'readonly':'readwrite')
      const store=tx.objectStore('instructions')
      let entries:Revision[]=[]
      tx.oncomplete=()=>resolve(entries)
      tx.onabort=()=>reject(tx.error)
      if(edit===null){store.delete(id);return}
      const read=store.get(id)
      read.onsuccess=()=>{
        entries=read.result??[]
        if(!Array.isArray(entries) || !entries.every(r=>typeof r?.system==='string' && Number.isSafeInteger(r.archived))){
          tx.abort()
          return
        }
        if(!edit || edit.previous===edit.current)return
        entries=entries.filter(r=>r.system!==edit.previous && r.system!==edit.current)
        entries.unshift({archived:Date.now(),system:edit.previous})
        store.put(entries.slice(0,historyLimit),id)
      }
    })
  } finally {db.close()}
}
export const readHistory=(suffix:string,id:string)=>history(suffix,id)
export const clearHistory=(suffix:string,id:string)=>history(suffix,id,null)
export async function archiveInstructions(suffix:string,id:string,previous:string,current:string) {
  if(previous===current)return true
  try {
    await history(suffix,id,{previous,current})
    return true
  } catch {
    // The editor reports this separately. The profile has already been saved.
    return false
  }
}
