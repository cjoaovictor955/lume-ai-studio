import {logic} from '../platform/logic.ts'
import type {Conversation,HistoryEntry,ListedMessage} from '../chat/chat.ts'
import type {Recent} from './workspace.ts'

type Cached={version:string,entry:HistoryEntry,size:number}
export type Catalog=Map<string,Cached>
type Result={entries:HistoryEntry[],next:Catalog,versions:Map<string,string>}

// Preserve JS enumeration order and the plain-object check. The reader
// decides how many values fit without materializing the values up front.
function fields(value:object,limit:number){
  if(Object.getPrototypeOf(value)!==Object.prototype)return
  const keys:string[]=[]
  // Include the first key that exceeds the budget, so Rust rejects the object.
  for(const key in value)if(keys.push(key)>limit)break
  return keys
}
export function smallChat(chat:Conversation):boolean{
  return logic().catalog_small(chat,fields)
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
    // A structured value here would evade the budget and alias the cached view.
    if(typeof text!=='string')throw new TypeError('Texto de mensagem inválido.')
    units+=text.length
    if(files)for(const {name} of files){
      if(typeof name!=='string')throw new TypeError('Nome de arquivo inválido.')
      fileCount++
      units+=name.length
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

// Compare JS identities locally. Pass one byte per key to Rust and clone the
// editable view only if the complete batch is still current.
function cachedList(rows:(Recent & {version?:string})[],keys:IDBValidKey[],previous:Catalog):Result|undefined{
  if(!previous.size || rows.length!==previous.size || keys.length!==rows.length)return
  const entries=new Array<HistoryEntry>(rows.length)
  const facts=new Uint8Array(rows.length)
  for(let i=0;i<rows.length;i++){
    const row=rows[i],hit=previous.get(row.id)
    if(!hit || hit.entry?.id!==row.id)return
    // Same recovery markers as CatalogReader. A caller may supply an older cache.
    const version=row.version
    const valid=typeof version==='string' && version && version!=='legacy' && version!=='removed'
    const entry=entries[i]=hit.entry
    facts[i]=(row.id===keys[i]?1:0)|(valid?2:0)|(hit.version===version?4:0)|
      (entry.turns.length?8:0)|(entry.name?16:0)|(row.label?32:0)
  }
  const {catalog_hit_labels,CatalogLabel}=logic()
  const labels=catalog_hit_labels(facts)
  if(!labels)return
  const versions=new Map<string,string>()
  for(let i=0;i<rows.length;i++){
    const row=rows[i],entry=copyEntry(entries[i])
    versions.set(row.id,row.version!)
    if(labels[i]===CatalogLabel.Draft)entry.draftTitle=row.label
    else if(labels[i]===CatalogLabel.Auto)entry.autoTitle=row.label
    entry.updated=row.updated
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
    const reused=cachedList(index.result,keys.result,previous)
    if(reused){
      finish=()=>reused
      return
    }
    const reader=new (logic().CatalogReader)(index.result,keys.result,previous,copyEntry,projectTurns)
    discard=()=>reader.free()
    tx.addEventListener('abort',discard,{once:true})
    finish=()=>reader.finish()
    const width=reader.parallelism()
    const ranges=typeof IDBKeyRange!=='undefined'
    function read(){
      const page=reader.request_page(ranges)
      if(!page)return
      const [at,count]=page
      if(count>1){
        const request=chats.getAll(IDBKeyRange.lowerBound(keys.result[at]),count)
        request.onsuccess=guarded(()=>{
          reader.receive_page(at,count,request.result)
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
