import type {Conversation,HistoryEntry,ListedMessage} from '../chat/chat.ts'
import type {Recent} from './workspace.ts'

type Row=Recent & {version?:string}
type Cached={version:string,entry:HistoryEntry,size:number}
export type Catalog=Map<string,Cached>

// Never retain credentials, attachments, settings, tool output or editor objects.
// The library can edit its returned records, so no object escapes from the cache.
const message=({text,files}:ListedMessage)=>({text,files:files?.map(({name})=>({name}))})
function project(chat:Conversation|HistoryEntry):HistoryEntry{
  const {id,name,autoTitle,organizedAt,folder,updated,temporary,branch,starred}=chat
  return {id,name,...(organizedAt && {organizedAt}),...(autoTitle && {autoTitle}),folder,updated,temporary,
    branch:branch && {...branch},starred,turns:chat.turns.map(t=>({
      prompt:message(t.prompt),answer:message(t.answer),favoritePrompt:t.favoritePrompt,favoriteAnswer:t.favoriteAnswer
    }))}
}

// Bound retained text and object overhead independently of the database size.
function weight(chat:HistoryEntry){
  let size=256+(chat.name?.length??0)+(chat.autoTitle?.length??0)+(chat.branch?.kind?.length??0)
  for(const {prompt,answer} of chat.turns){
    size+=160+prompt.text.length+answer.text.length
    for(const files of [prompt.files,answer.files])if(files)for(const file of files)size+=40+(file.name?.length??0)
  }
  return size
}

export function readCatalog(tx:IDBTransaction,previous:Catalog){
  const entries:HistoryEntry[]=[]
  const next:Catalog=new Map()
  const versions=new Map<string,string>()
  const chats=tx.objectStore('chats')
  const index=tx.objectStore('recent').getAll()
  // Keys are authoritative even for legacy chats with missing sidebar metadata.
  // All reads share one transaction, including the guards used by organize/remove.
  const keys=chats.getAllKeys()
  keys.onsuccess=()=>{
    const rows=new Map((index.result as Row[]).map(row=>[row.id,row]))
    let remaining=4*1024*1024
    let cursor=0
    function accept(at:number,entry:HistoryEntry,row:Row|undefined,cached?:Cached){
      if(row){
        const version=row.version
        versions.set(entry.id,version??'legacy')
        if(version && next.size<4096 && remaining>0){
          const size=cached?.size??weight(entry)
          if(size<=remaining){
            next.set(entry.id,cached??{version,entry,size})
            remaining-=size
          }
        }
        if(cached || next.has(entry.id))entry=project(entry)
        if(!entry.turns.length)entry.draftTitle=row.label
        else if(!entry.name && row.label)entry.autoTitle=row.label
        entry.updated=row.updated
      }
      entries[at]=entry
    }
    function readNext(){
      while(cursor<keys.result.length){
        const at=cursor++
        const key=keys.result[at]
        const row=typeof key==='string'?rows.get(key):undefined
        const cached=row?.version && previous.get(row.id)
        if(cached && cached.version===row?.version){
          accept(at,cached.entry,row,cached)
          continue
        }
        const request=chats.get(key)
        request.onsuccess=()=>{
          const chat:Conversation=request.result
          accept(at,project(chat),rows.get(chat.id))
          readNext()
        }
        return
      }
    }
    // Keep only a few full records in flight, even on a cold start.
    for(let i=0;i<4;i++)readNext()
  }
  return {entries,next,versions}
}
