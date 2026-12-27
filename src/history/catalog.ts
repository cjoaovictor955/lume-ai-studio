import {logic} from '../platform/logic.ts'
import type {HistoryEntry,ListedMessage} from '../chat/chat.ts'
import type {Recent} from './workspace.ts'

type Cached={version:string,entry:HistoryEntry,size:number}
export type Catalog=Map<string,Cached>
type Result={entries:HistoryEntry[],next:Catalog,versions:Map<string,string>}

// Rust has already removed settings, attachments and private fields. Copy the
// mutable parts of that view together instead of crossing Wasm for each field.
function copyMessage({text,files}:ListedMessage){
  return {text,files:files?.map(({name})=>({name}))}
}
function copyTurn({prompt,answer,favoritePrompt,favoriteAnswer}:HistoryEntry['turns'][number]){
  return {prompt:copyMessage(prompt),answer:copyMessage(answer),favoritePrompt,favoriteAnswer}
}
export function copyEntry(entry:HistoryEntry):HistoryEntry{
  return {...entry,branch:entry.branch && {...entry.branch},turns:entry.turns.map(copyTurn)}
}

// Only the same set of unique IndexedDB primary keys can reuse the entire map.
// Keep JS strings on the host. Rust receives six booleans per row in key order.
function cachedList(rows:(Recent & {version?:string})[],keys:IDBValidKey[],previous:Catalog):Result|undefined{
  if(!previous.size || rows.length!==previous.size || keys.length!==rows.length)return
  const hits:Cached[]=[]
  const facts=new Uint8Array(rows.length*6)
  for(let i=0,j=0;i<rows.length;i++){
    const row=rows[i]
    const hit=previous.get(row.id)
    if(!hit)return
    hits.push(hit)
    facts[j++]=Number(row.id===keys[i])
    facts[j++]=Number(!!row.version)
    facts[j++]=Number(hit.version===row.version)
    facts[j++]=Number(!!hit.entry.turns.length)
    facts[j++]=Number(!!hit.entry.name)
    facts[j++]=Number(!!row.label)
  }
  const {catalog_hits,CatalogLabel}=logic()
  const labels=catalog_hits(facts)
  if(!labels)return
  const versions=new Map<string,string>()
  const entries=new Array<HistoryEntry>(rows.length)
  for(let i=0;i<rows.length;i++){
    const row=rows[i]
    const entry=copyEntry(hits[i].entry)
    if(labels[i]===CatalogLabel.Draft)entry.draftTitle=row.label
    else if(labels[i]===CatalogLabel.Auto)entry.autoTitle=row.label
    entry.updated=row.updated
    versions.set(row.id,hits[i].version)
    entries[i]=entry
  }
  return {entries,next:previous,versions}
}

// Keep all requests in the same transaction. Do not publish a partially read
// cache if a later request aborts, or let a Promise close the transaction early.
export function readCatalog(tx:IDBTransaction,previous:Catalog):()=>Result{
  const chats=tx.objectStore('chats')
  const index=tx.objectStore('recent').getAll()
  const keys=chats.getAllKeys()
  let finish:()=>Result
  keys.onsuccess=()=>{
    const cached=cachedList(index.result,keys.result,previous)
    if(cached){
      finish=()=>cached
      return
    }
    const reader=new (logic().CatalogReader)(index.result,keys.result,previous,copyEntry)
    tx.addEventListener('abort',()=>reader.free(),{once:true})
    finish=()=>reader.finish()
    const width=reader.parallelism()
    function read(){
      const at=reader.request()
      if(at<0)return
      const request=chats.get(keys.result[at])
      request.onsuccess=()=>{
        reader.receive(at,request.result)
        read()
      }
    }
    for(let i=0;i<width;i++)read()
  }
  return ()=>finish()
}
