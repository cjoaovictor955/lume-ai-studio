import {logic} from '../platform/logic.ts'
import type {Conversation,HistoryEntry,ListedMessage} from '../chat/chat.ts'
import type {Recent} from './workspace.ts'

type Cached={version:string,entry:HistoryEntry,size:number}
export type Catalog=Map<string,Cached>
type Result={entries:HistoryEntry[],next:Catalog,versions:Map<string,string>}

// Local I/O hint only. Never serialize a chat just to estimate its size,
// or walk unbounded tool results and generated images during a save.
export function smallChat(chat:Conversation){
  if(!chat.settings || !Array.isArray(chat.turns) || chat.turns.length>64)return false
  let remaining=128*1024
  function fits(value:unknown,depth:number):boolean{
    remaining-=32
    if(typeof value==='string')remaining-=value.length
    if(remaining<0 || depth>10)return false
    if(!value || typeof value!=='object')return true
    if(Array.isArray(value)){
      if(value.length*32>remaining)return false
      for(const item of value)if(!fits(item,depth+1))return false
      return true
    }
    if(Object.getPrototypeOf(value)!==Object.prototype)return false
    for(const key in value){
      remaining-=key.length
      if(!fits((value as Record<string,unknown>)[key],depth+1))return false
    }
    return true
  }
  return fits(chat,0)
}

// Used for both raw and cached turns. Read only listed fields, never file data,
// provider metadata, tool output or summaries.
function copyMessage({text,files}:ListedMessage){
  return {text,files:Array.isArray(files)?files.map(({name})=>({name})):undefined}
}
function copyTurn({prompt,answer,favoritePrompt,favoriteAnswer}:HistoryEntry['turns'][number]){
  return {prompt:copyMessage(prompt),answer:copyMessage(answer),favoritePrompt,favoriteAnswer}
}
export function projectTurns(source:HistoryEntry['turns']){
  let units=0,fileCount=0
  function measure({text,files}:ListedMessage){
    if(typeof text==='string')units+=text.length
    if(files)for(const {name} of files){
      fileCount++
      if(typeof name==='string')units+=name.length
    }
  }
  const turns=source.map(turn=>{
    const item=copyTurn(turn)
    measure(item.prompt)
    measure(item.answer)
    return item
  })
  return {turns,units,fileCount}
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
  let discard:(()=>void)|undefined
  let failed=false
  // An exception escaping an IDB event becomes a generic transaction abort.
  // Drain pending reads without scheduling more and reject with the original
  // error on completion. An actual abort still owns its own cleanup.
  function guarded(action:()=>void){
    return ()=>{
      if(failed)return
      try{action()}catch(error){
        failed=true
        finish=()=>{discard?.();throw error}
      }
    }
  }
  keys.onsuccess=guarded(()=>{
    const cached=cachedList(index.result,keys.result,previous)
    if(cached){
      finish=()=>cached
      return
    }
    const reader=new (logic().CatalogReader)(index.result,keys.result,previous,copyEntry,projectTurns)
    discard=()=>reader.free()
    tx.addEventListener('abort',discard,{once:true})
    finish=()=>reader.finish()
    const width=reader.parallelism()
    // With an empty cache every key is a miss. Group only consecutive
    // small bodies. An orphaned or legacy row must be read individually.
    const rows=index.result
    let pages:Uint8Array|undefined
    if(!previous.size && typeof IDBKeyRange!=='undefined'){
      const small=new Uint8Array(keys.result.length)
      for(let i=0;i<small.length;i++)small[i]=Number(rows[i]?.smallChat===true && rows[i].id===keys.result[i])
      pages=logic().catalog_pages(small)
    }
    function read(){
      const at=reader.request()
      if(at<0)return
      const count=pages?.[at]??1
      if(count>1){
        for(let i=1;i<count;i++)if(reader.request()!==at+i)throw Error('Histórico incompleto.')
        const request=chats.getAll(IDBKeyRange.lowerBound(keys.result[at]),count)
        request.onsuccess=guarded(()=>{
          const batch=request.result
          if(batch.length!==count)throw Error('Histórico incompleto.')
          for(let i=0;i<count;i++)reader.receive(at+i,batch[i])
          read()
        })
        return
      }
      const request=chats.get(keys.result[at])
      request.onsuccess=guarded(()=>{
        reader.receive(at,request.result)
        read()
      })
    }
    for(let i=0;i<width;i++)read()
  })
  return ()=>finish()
}
