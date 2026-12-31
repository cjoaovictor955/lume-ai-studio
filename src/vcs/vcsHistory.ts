import type {Settings} from '../../shared/types.ts'
import type {Doc} from './extensions.ts'
import {logic} from '../platform/logic.ts'
import {restoreSettings} from '../chat/chat.ts'

export type Agent={
  id:string,name:string,description:string,settings:Settings,locked:boolean,
  automatic?:boolean,automate?:boolean,actionLimit?:number,roundLimit?:number,
  deep?:boolean,retrieve?:boolean,matchesOnly?:boolean,docs:Doc[],skills?:string[],plugins?:string[],starters?:string[]
}
export type Revision={archived:number,system:string}
export const historyLimit=10

export function agentSettings(a:Agent):Settings {
  return logic().vcs_agent_settings(a,restoreSettings(a.settings))
}

export function duplicateAgent(source:Agent,name:string):Agent {
  return logic().vcs_duplicate_agent(source,restoreSettings(source.settings),crypto.randomUUID(),name)
}
export function unusedDocs(previous:Doc[],remaining:Agent[]):Doc[] {
  return logic().vcs_unused_docs(previous,remaining)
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
        const revisions:Revision[]|undefined=logic().vcs_revisions(read.result,edit,edit?Date.now():0,historyLimit)
        if(!revisions){tx.abort();return}
        entries=revisions
        if(edit)store.put(entries,id)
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
