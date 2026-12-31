import {readCatalog,smallChat,type Catalog} from './catalog.ts'
import type { Attachment, Settings } from '../../shared/types.ts'
import {joinDraft} from '../chat/drafts.ts'
import {organizedHistory,versionSnapshot} from './versions.ts'
import {bindings,ensureLogic,logic} from '../platform/logic.ts'
import type {Link} from './messageVersions.ts'
import {t} from '../ui/i18n.ts'
import { conversation, restoreSettings, storedSettings, opening, isPlaceholder, title, type Conversation, type HistoryEntry } from '../chat/chat.ts'

export type Snapshot = { edit?:{id:string,text:string,partial?:string}, citation?:string, chat: Conversation, text: string, files: Attachment[], partial?: string, pending: boolean }
export type Recent = { organizedAt?:number, named?:boolean, opening?:string, topicVersion?:number, starred?:boolean, id: string, updated: number, label: string, branch: boolean, parent?:string, thread?:string|null, automatic?:boolean, link?:Link|null, configuredOnly?:boolean, draftVisible?:boolean, draft: boolean, pending: boolean }
export function showsDraft(row:Recent):boolean{
  return logic().shows_draft(row)
}
export const empty = (chat: Conversation): Snapshot => ({ chat, text:'', files:[], pending:false })
const host={
  opening,title,restoreSettings,storedSettings,joinDraft,
  get expenses(){return t('Uso de ferramentas','Tool usage','Uso de herramientas')},
  get system(){return t('Prompt do sistema','System prompt','Prompt del sistema')},
  get draft(){return t('Rascunho','Draft','Borrador')}
}
export function summarize(state:Snapshot):Recent|undefined{
  ensureLogic()
  return bindings.summarize_snapshot(state,host)
}
export function sidebarRows(groups:ReturnType<typeof versionSnapshot<Recent>>,active?:string,
  order?:Uint32Array):Recent[]{
  const {snapshot}=groups
  const plan=logic().sidebar_plan(groups.native,snapshot,active,isPlaceholder,order)
  const rows=new Array<Recent>(plan.length/4)
  for(let i=0,j=0;i<plan.length;i+=4,j++){
    const row=snapshot[plan[i]],starred=snapshot[plan[i+1]].starred
    const branch=!!plan[i+2],label=snapshot[plan[i+3]].label
    rows[j]=branch===row.branch && starred===row.starred && label===row.label
      ? row : {...row,label,starred,branch}
  }
  return rows
}

const pointer = 'lume.active.1'
const reloadDraft = 'lume.draft.reload.2'
const previousReload = 'lume.draft.reload.1'
type Parts=Pick<Snapshot,'files'|'citation'>
export type RestoredParts=Parts & {review:boolean}

export function activeId(suffix = '') {
  try { return sessionStorage.getItem(pointer+suffix) ?? localStorage.getItem(pointer+suffix) }
  catch { return null }
}
export function pointTo(chat: Conversation, suffix = '') {
  // Each tab remembers its own chat. A new tab uses the last selection.
  const id = chat.temporary ? '' : chat.id
  sessionStorage.setItem(pointer+suffix,id)
  localStorage.setItem(pointer+suffix,id)
}

const stores = ['chats','recent','drafts']
export async function openWorkspace(blocked: () => void, suffix = '') {
  return new Workspace(await openDatabase(blocked,suffix),suffix)
}

// The planning worker only reads the shared history. Reuse the upgrade
// and transaction code without pulling in the full editor or its bindings.
export async function openHistoryReader(blocked:()=>void,suffix='') {
  const db=await openDatabase(blocked,suffix)
  return {cloudSnapshot:()=>cloudSnapshot(db),close:()=>db.close()}
}

function openDatabase(blocked:()=>void,suffix:string) {
  return new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open('lume-local'+suffix,2)
    request.onblocked = blocked
    request.onupgradeneeded = event => {
      const db = request.result
      const recent = db.createObjectStore('recent',{keyPath:'id'})
      db.createObjectStore('drafts')
      if (!event.oldVersion) db.createObjectStore('chats',{keyPath:'id'})
      else {
        // Build the small sidebar index once without loading all old attachments together.
        const scan = request.transaction!.objectStore('chats').openCursor()
        scan.onsuccess = () => {
          const cursor = scan.result
          if (!cursor) return
          const row = summarize(empty(cursor.value))
          if (row) recent.put(row)
          cursor.continue()
        }
      }
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
}

function transaction<T>(db: IDBDatabase, names: string[], mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => () => T) {
  return new Promise<T>((resolve,reject) => {
    const tx = db.transaction(names,mode)
    tx.onabort = () => reject(tx.error ?? new Error('Gravação interrompida.'))
    try {
      const result = run(tx)
      tx.oncomplete = () => {
        try { resolve(result()) } catch (error) { reject(error) }
      }
    } catch (error) { tx.abort(); reject(error) }
  })
}

export class WorkspaceConflict extends Error {}

// Older rows conflate recoverable data with an unsent message. Inspect just
// those drafts once. Empty file lists have no key, so no attachment is loaded.
async function backfillDrafts(db:IDBDatabase,rows:(Recent & {version?:string})[]){
  for(const batch of logic().draft_batches(rows) as Recent[][]){
    await transaction(db,['recent','drafts'],'readwrite',tx=>{
      const index=tx.objectStore('recent')
      const drafts=tx.objectStore('drafts')
      for(const row of batch){
        const request=index.get(row.id)
        request.onsuccess=()=>{
          const current=request.result
          if(!logic().needs_draft_indicator(row,current))return
          const draft=drafts.get(row.id)
          const files=drafts.getAllKeys([row.id,'files'])
          files.onsuccess=()=>{
            row.draftVisible=logic().draft_visible(draft.result,files.result.length>0)
            index.put({...current,draftVisible:row.draftVisible})
          }
        }
      }
      return ()=>undefined
    })
  }
}

// One consistent, credential-free snapshot. Unsent drafts stay local.
function cloudSnapshot(db:IDBDatabase) {
  ensureLogic()
  return transaction(db,stores,'readonly',tx => {
    const chats=tx.objectStore('chats').getAll()
    const recent=tx.objectStore('recent').getAll()
    const base=tx.objectStore('drafts').get(['sync','base'])
    const file=tx.objectStore('drafts').get(['sync','file'])
    return () => ({
      chats:bindings.shared_history(chats.result) as Conversation[],
      recent:recent.result as (Recent & {version?:string})[],
      base:(base.result ?? {}) as Record<string,string>,
      file:file.result as string|undefined
    })
  })
}

export class Workspace {
  private versions = new Map<string,string>()
  private writes?:bindings.DraftWrites
  // Inspecting the library must not authorize an older editor to overwrite a newer draft.
  private listedVersions = new Map<string,string>()
  private db: IDBDatabase
  readonly suffix: string
  constructor(db: IDBDatabase, suffix = '') { this.db = db; this.suffix = suffix }
  cloudSnapshot() {
    return cloudSnapshot(this.db)
  }
  applyCloud(before: Pick<Awaited<ReturnType<Workspace['cloudSnapshot']>>,'recent'|'base'|'file'>, changes: Map<string,Conversation|undefined>, base: Record<string,string>, file=before.file) {
    return transaction(this.db,stores,'readwrite',tx => {
      const recent = tx.objectStore('recent')
      const chats = tx.objectStore('chats')
      const drafts = tx.objectStore('drafts')
      const previous = new Map(before.recent.map(row=>[row.id,row]))
      const applied = new Map(previous)
      const check = drafts.get(['sync','base'])
      check.onsuccess = () => {
        if (!logic().valid_base(check.result,before.base)) tx.abort()
      }
      const currentFile = drafts.get(['sync','file'])
      currentFile.onsuccess = () => {
        if (currentFile.result !== before.file) tx.abort()
      }
      for (const [id,chat] of changes) {
        const request = recent.get(id)
        request.onsuccess = () => {
          const old = previous.get(id)
          const action=logic().cloud_action(old,request.result,chat)
          if(action==='abort'){tx.abort();return}
          if(action==='put'){
            const row=logic().cloud_row(chat,old,crypto.randomUUID(),host)
            chats.put(chat)
            recent.put(row)
            if(!old)drafts.delete([id,'revision'])
            applied.set(id,row)
          }else if(action==='remove'){
            applied.delete(id)
            recent.delete(id)
            chats.delete(id)
            drafts.delete([id,'edit'])
            drafts.put('removed',[id,'revision'])
          }
        }
      }
      drafts.put(base,['sync','base'])
      if(file!==undefined && file!==before.file) drafts.put(file,['sync','file'])
      return () => ({recent:[...applied.values()],base,file})
    })
  }
  async recent() {
    const rows=await transaction(this.db,['recent'],'readonly', tx => {
      const request = tx.objectStore('recent').getAll()
      return () => logic().sorted_history(request.result) as Recent[]
    })
    await backfillDrafts(this.db,rows)
    // Repair old previews without replacing a title or a revision token.
    for(const batch of logic().backfill_batches(rows) as Recent[][]){
      await transaction(this.db,['recent','chats'],'readwrite',tx=>{
        const index=tx.objectStore('recent')
        for(const row of batch){
          const current=index.get(row.id)
          current.onsuccess=()=>{
            if(!logic().need_backfill(row,current.result))return
            const chat=tx.objectStore('chats').get(row.id)
            chat.onsuccess=()=>{
              if(logic().backfill(row,current.result,chat.result,host))index.put(current.result)
            }
          }
        }
        return ()=>undefined
      })
    }
    return rows
  }
  private catalog:Catalog=new Map()
  list() {
    return transaction(this.db,['chats','recent'],'readonly',tx => {
      const finish=readCatalog(tx,this.catalog)
      return () => {
        const {entries,next,versions}=finish()
        const list=logic().sorted_history(organizedHistory(entries)) as HistoryEntry[]
        this.listedVersions=versions
        this.catalog=next
        return list
      }
    })
  }
  previewTurn(id:string,index:number){
    // A preview never updates the revision guard, active chat, settings or draft.
    return transaction(this.db,['chats'],'readonly',tx=>{
      const request=tx.objectStore('chats').get(id)
      return ():Conversation['turns'][number]|undefined=>logic().preview_turn(id,index,request.result)
    })
  }
  // Export only the revision approved by the merge. A later local edit must
  // neither leak into a public copy nor be replaced by a folder assignment.
  syncedChat(id:string,version:string|undefined){
    return transaction(this.db,['recent','chats'],'readonly',tx=>{
      const row=tx.objectStore('recent').get(id)
      const chat=tx.objectStore('chats').get(id)
      return ():Conversation=>{
        const value:Conversation=chat.result
        if(!logic().can_export(id,version,row.result,value))
          throw new WorkspaceConflict('A conversa mudou durante a sincronização.')
        return value
      }
    })
  }
  private visits?:bindings.VisitCache
  // While the user is reading a chat, keep its raw settings alongside the
  // shallow display copy. Neither key nor value pins a closed conversation.
  private visitBodies=new WeakMap<Conversation,Conversation>()
  private readRecord(id: string, cache?:bindings.VisitCache) {
    return transaction(this.db,stores,'readonly',tx => {
      const chats=tx.objectStore('chats')
      const candidate=cache?.candidate(id)
      // Cold reads issue every request together. A potential hit verifies the
      // primary key and revision before deciding whether to fetch the body.
      const key=candidate ? chats.getKey(id) : undefined
      const row = tx.objectStore('recent').get(id)
      let chat:IDBRequest<Conversation>|undefined, reused:Conversation|undefined
      if(cache && key)row.onsuccess=()=>{
        reused=cache.reuse(candidate,row.result,key.result)
        if(!reused)chat=chats.get(id)
      }
      else chat=chats.get(id)
      const draft = tx.objectStore('drafts').get(id)
      const files = tx.objectStore('drafts').get([id,'files'])
      const edit = tx.objectStore('drafts').get([id,'edit'])
      const blank = tx.objectStore('drafts').get([id,'revision'])
      return () => {
        const body=reused??chat?.result
        // restore_snapshot resolves the provider and replaces settings. Keep
        // the stored limits intact so each switch revalidates the model.
        const state:Snapshot|undefined=logic().restore_snapshot(id,{
          row:row.result,chat:cache && body?{...body}:body,draft:draft.result,files:files.result,edit:edit.result,
          blankVersion:blank.result
        },this.versions,host)
        cache?.remember(id,row.result,body)
        if(cache && state && body)this.visitBodies.set(state.chat,body)
        this.writes?.forget(id)
        return {state,version:state?this.versions.get(id):blank.result as string|undefined}
      }
    })
  }
  async read(id:string) { return (await this.readRecord(id)).state }
  // Editor navigation only. Existing turns are shared and must be treated as
  // immutable. Use read() for independent, mutable copies.
  async visit(id:string) {
    if(typeof WeakRef!=='function')return this.read(id)
    ensureLogic()
    return (await this.readRecord(id,this.visits??=new bindings.VisitCache())).state
  }
  async start(defaults: Settings) {
    const recent = await this.recent()
    const id:string|undefined=logic().start_id(recent,activeId(this.suffix),versionSnapshot(recent).native)
    const record = id ? await this.readRecord(id) : undefined
    const state = record?.state
    const recovery=this.takeDraft(id,state,record?.version??null)
    return { state:state ?? empty(conversation(defaults)), recent, db:this, ...recovery }
  }
  // Only on page exit, never on each keypress. Do not copy attachments,
  // settings, the transcript or interrupted requests into session storage.
  keepDraft(state:Snapshot) {
    const record=this.writes?.reload_record(state)
    if(!record)return
    try {
      sessionStorage.setItem(reloadDraft+this.suffix,JSON.stringify(record))
    } catch { /* Storage blocked or full. The guarded IndexedDB writes still run. */ }
  }
  private takeDraft(id:string|undefined,state:Snapshot|undefined,version:string|null):
    {restoredDraft:string,restoredParts:RestoredParts|undefined}|undefined {
    const key=reloadDraft+this.suffix
    let record:unknown,legacy:boolean
    try {
      const raw=sessionStorage.getItem(key)
      const older=sessionStorage.getItem(previousReload+this.suffix)
      if(older)sessionStorage.removeItem(previousReload+this.suffix)
      if(raw)sessionStorage.removeItem(key)
      const value=raw || older
      if(!value)return
      legacy=!raw
      record=JSON.parse(value)
    } catch { return } // A broken or unavailable tab cache must not block history.
    return logic().take_draft(record,legacy,id,state,version)
  }
  private write(id: string, source: 'editor' | 'library',
    run: (tx: IDBTransaction, row: IDBRequest<Recent | undefined>, mark:(version:string)=>void) => () => void) {
    let failure:unknown
    return transaction(this.db,stores,'readwrite',tx => {
      // Check and write within one transaction. Abort all queued changes on a stale tab.
      const guard = tx.objectStore('recent').get(id)
      const drafts=tx.objectStore('drafts')
      const key=[id,'revision']
      let finish:()=>void
      const check = (current?:Recent|{version:string}) => {
        try {
          if (!logic().may_write(id,source==='library',current,this.versions,this.listedVersions)) {
            throw new WorkspaceConflict('Alteração em outra aba.')
          }
          // Plan the delta only after preceding transactions have settled.
          let mark:string|undefined
          finish=run(tx,guard,version=>{mark=version})
          if(mark)drafts.put(mark,key)
          else if(!guard.result && current)drafts.delete(key)
        } catch(error) {
          failure=error
          tx.abort()
        }
      }
      guard.onsuccess = () => {
        if(guard.result)return check(guard.result)
        // Absence from the sidebar can mean new, cleared or deleted. Only
        // update this separate, content-free guard after checking its old value.
        const blank=drafts.get(key)
        blank.onsuccess=()=>check(blank.result?{version:blank.result}:undefined)
      }
      return ()=>finish()
    }).catch(error => {
      throw failure??error
    })
  }
  save(state: Snapshot, previous?: Snapshot) {
    const id:string=logic().save_id(state.chat)
    const version=crypto.randomUUID()
    const writes=this.writes??=new bindings.DraftWrites(this.versions)
    const write=writes.begin(id,version,state,previous)
    return this.write(id,'editor',(tx,current,mark)=>{
      const drafts=tx.objectStore('drafts')
      const chats=tx.objectStore('chats')
      const recent=tx.objectStore('recent')
      const persist=(key:IDBValidKey,value:unknown)=>{
        if(value===undefined)drafts.delete(key)
        else drafts.put(value,key)
      }
      let small=(current.result as (Recent & {smallChat?:boolean})|undefined)?.smallChat
      logic().save_snapshot(state,writes.confirmed(write)?previous:undefined,version,host,{
        edit:(value:Snapshot['edit'])=>persist([id,'edit'],value),
        recover(parent:string){
          const key=[parent,'edit']
          const pending=drafts.get(key)
          pending.onsuccess=()=>{if(pending.result?.id===id)drafts.delete(key)}
        },
        blank(value:unknown){chats.delete(id);recent.delete(id);drafts.put(value,id);mark(version)},
        chat:(value:Conversation)=>{small=smallChat(value);chats.put(value)},
        recent:(value:Recent)=>recent.put(small?{...value,smallChat:true}:value),
        draft:(value:unknown)=>persist(id,value),
        files:(value:Attachment[]|undefined)=>persist([id,'files'],value)
      })
      return () => writes.commit(write,this.listedVersions)
    }).catch(error=>{
      if(!(error instanceof WorkspaceConflict))writes.interrupt(write)
      throw error
    }).finally(()=>writes.finish(write))
  }
  card(id:string) {
    return transaction(this.db,['chats','recent'],'readonly',tx=>{
      const row=tx.objectStore('recent').get(id)
      const chat=tx.objectStore('chats').get(id)
      return ():HistoryEntry=>{
        const entry=logic().library_card(id,row.result,chat.result,this.listedVersions)
        if(!entry)throw new WorkspaceConflict()
        return entry
      }
    })
  }
  organize(chat: HistoryEntry) {
    const version = crypto.randomUUID()
    return this.write(chat.id,'library',(tx,request) => {
      const recent = tx.objectStore('recent')
      const get = tx.objectStore('chats').get(chat.id)
      get.onsuccess = () => {
        if(!logic().organize_chat(chat,request.result,get.result,version,host)){tx.abort();return}
        recent.put(request.result)
        tx.objectStore('chats').put(get.result)
      }
      return () => { this.listedVersions.set(chat.id,version) }
    })
  }
  discardEmpty(id: string) {
    return transaction(this.db,['drafts'],'readwrite',tx => {
      const drafts = tx.objectStore('drafts')
      const request = drafts.get(id)
      const original = drafts.get([id,'revision'])
      original.onsuccess = () => {
        if(logic().can_discard_blank(id,request.result,original.result,this.versions)){
          drafts.delete(id)
          drafts.put('removed',[id,'revision'])
        }
      }
      return () => undefined
    })
  }
  remove(id: string) {
    return this.write(id,'library',(tx,_,mark) => {
      mark('removed')
      for (const name of stores) tx.objectStore(name).delete(id)
      tx.objectStore('drafts').delete([id,'files'])
      tx.objectStore('drafts').delete([id,'edit'])
      return () => {
        this.versions.delete(id)
        this.listedVersions.delete(id)
        this.writes?.forget(id)
      }
    })
  }
}
