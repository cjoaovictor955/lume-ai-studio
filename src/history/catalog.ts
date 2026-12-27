import {logic} from '../platform/logic.ts'
import type {HistoryEntry} from '../chat/chat.ts'

export type Catalog=Map<string,{version:string,entry:HistoryEntry,size:number}>
type Result={entries:HistoryEntry[],next:Catalog,versions:Map<string,string>}

// Keep all requests in the same transaction. Do not publish a partially read
// cache if a later request aborts, or let a Promise close the transaction early.
export function readCatalog(tx:IDBTransaction,previous:Catalog):()=>Result{
  const chats=tx.objectStore('chats')
  const index=tx.objectStore('recent').getAll()
  const keys=chats.getAllKeys()
  let finish:()=>Result
  keys.onsuccess=()=>{
    const reader=new (logic().CatalogReader)(index.result,keys.result,previous)
    tx.addEventListener('abort',()=>reader.free(),{once:true})
    finish=()=>reader.finish()
    function read(){
      const at=reader.request()
      if(at<0)return
      const request=chats.get(keys.result[at])
      request.onsuccess=()=>{
        reader.receive(at,request.result)
        read()
      }
    }
    for(let i=0;i<reader.parallelism();i++)read()
  }
  return ()=>finish()
}
