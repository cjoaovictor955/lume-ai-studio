import type {Report,Team} from './team.ts'
import {t} from '../ui/i18n.ts'

export type Task={id:string,text:string,done:boolean}
export type Desk={task:string,tasks:Task[],team:Team,history:Report[],notes:boolean}
type Snapshot={revision:string,key:string,data:Desk}

// A separate database keeps project work out of chat history, Drive backups
// and the storage quota for small preferences. Raw project files stay in RAM.
function database():Promise<IDBDatabase>{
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

export async function readDesk(key:string):Promise<Snapshot|undefined>{
  const db=await database()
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
  const db=await database()
  try{
    return await new Promise<string>((ok,fail)=>{
      const next=crypto.randomUUID()
      const tx=db.transaction(historyChanged?['desks','reports']:['desks'],'readwrite')
      const store=tx.objectStore('desks')
      const request=store.get(key)
      let conflict=false
      tx.oncomplete=()=>ok(next)
      tx.onabort=()=>fail(conflict?new Error(t('Outra aba alterou o projeto. Copie seu trabalho antes de atualizar.',
        'Another tab changed the project. Copy your work before refreshing.',
        'Otra pestaña cambió el proyecto. Copia tu trabajo antes de actualizar.')):tx.error)
      request.onsuccess=()=>{
        if(request.result?.revision!==revision){conflict=true;tx.abort();return}
        const {history,...draft}=data
        store.put({key,revision:next,data:draft})
        if(historyChanged)tx.objectStore('reports').put(history,key)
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
