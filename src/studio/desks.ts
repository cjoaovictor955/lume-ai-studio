import type {Report,Team} from './team.ts'
import {logic} from '../platform/logic.ts'
import {t} from '../ui/i18n.ts'

export type Task={id:string,text:string,done:boolean}
export type Desk={task:string,tasks:Task[],team:Team,history:Report[],notes:boolean,excerpts?:string[]}
type Snapshot={revision:string,key:string,data:Desk}

// Keep the original v1 keys readable by older clients. Sync metadata has
// compound keys, disjoint from the string keys used by every working desk.
export function deskDatabase():Promise<IDBDatabase>{
  return new Promise((ok,fail)=>{
    const request=indexedDB.open('lume-teams',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('desks',{keyPath:'key'})
      request.result.createObjectStore('reports')
    }
    request.onerror=()=>fail(request.error)
    request.onsuccess=()=>ok(request.result)
  })
}

const active=new Map<string,()=>boolean>()
export function activateDesk(key:string,busy:()=>boolean){
  active.set(key,busy)
  return ()=>{if(active.get(key)===busy)active.delete(key)}
}
export function deskBusy(key:string){return active.get(key)?.()??false}

export function deskChanged(key:string){
  if(typeof window==='undefined')return
  const suffix:string|undefined=logic().desk_suffix(key,false)
  if(suffix!==undefined)window.dispatchEvent(new CustomEvent('lume-desks',{detail:suffix}))
}

// Editing, imports and recovery share the v1 split between draft and history.
// The caller checks revisions and owns the transaction.
export function putDesk(tx:IDBTransaction,key:string,desk:Desk,revision:string,historyChanged:boolean){
  const {history,...data}=desk
  tx.objectStore('desks').put({key,revision,data})
  if(historyChanged)tx.objectStore('reports').put(history,key)
}

export async function readDesk(key:string):Promise<Snapshot|undefined>{
  const db=await deskDatabase()
  try{
    return await new Promise<Snapshot|undefined>((ok,fail)=>{
      const tx=db.transaction(['desks','reports'])
      const draft=tx.objectStore('desks').get(key)
      const runs=tx.objectStore('reports').get(key)
      tx.onabort=()=>fail(tx.error)
      tx.oncomplete=()=>{
        const saved=draft.result
        if(saved)saved.data.history=runs.result??[]
        ok(saved)
      }
    })
  }finally{db.close()}
}

// Keep large completed responses out of the read/modify/write cycle on each keystroke.
async function persist(key:string,data:Desk,revision:string|undefined,historyChanged:boolean){
  const db=await deskDatabase()
  try{
    return await new Promise<string>((ok,fail)=>{
      const next=crypto.randomUUID()
      const tx=db.transaction(historyChanged?['desks','reports']:['desks'],'readwrite')
      const store=tx.objectStore('desks')
      const request=store.get(key)
      let conflict=false
      tx.oncomplete=()=>{ok(next);deskChanged(key)}
      tx.onabort=()=>fail(conflict?new Error(t('Outra aba alterou o projeto. Copie seu trabalho antes de atualizar.',
        'Another tab changed the project. Copy your work before refreshing.',
        'Otra pestaña cambió el proyecto. Copia tu trabajo antes de actualizar.')):tx.error)
      request.onsuccess=()=>{
        if(request.result?.revision!==revision){conflict=true;tx.abort();return}
        putDesk(tx,key,data,next,historyChanged)
      }
    })
  }finally{db.close()}
}

export function writeDesk(key:string,data:Desk,revision?:string){
  return persist(key,data,revision,true)
}

// Coalesce keystrokes during a write. Flush always waits for the newest edit.
export class DeskWriter{
  private revision?:string
  private pending?:Desk
  private history?:Report[]
  private writing?:Promise<void>
  private failure?:unknown
  private key:string
  constructor(key:string,revision?:string,history?:Report[]){
    this.key=key;this.revision=revision;this.history=history
  }
  get currentRevision(){return this.revision}
  get busy(){return !!this.writing||this.failure!==undefined}
  save(data:Desk){
    this.pending=data
    return this.writing??=this.consume()
  }
  async flush(){
    while(this.writing)await this.writing
    if(this.failure)throw this.failure
  }
  private async consume(){
    try{
      while(this.pending){
        const data=this.pending
        this.pending=undefined
        this.revision=await persist(this.key,data,this.revision,this.history!==data.history)
        this.history=data.history
        this.failure=undefined
      }
    }catch(reason){
      this.failure=reason
      throw reason
    }finally{this.writing=undefined}
  }
}
