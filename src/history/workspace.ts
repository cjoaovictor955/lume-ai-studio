import type { Attachment, Settings } from '../../shared/types.ts'
import {joinDraft} from '../chat/drafts.ts'
import {automaticVersion,organizedHistory,versionGroups} from './versions.ts'
import {versionLink,type Link} from './messageVersions.ts'
import {t} from '../ui/i18n.ts'
import { conversation, restoreSettings, storedSettings, opening, title, type Conversation, type HistoryEntry, type ListedMessage } from '../chat/chat.ts'

export type Snapshot = { edit?:{id:string,text:string,partial?:string}, citation?:string, chat: Conversation, text: string, files: Attachment[], partial?: string, pending: boolean }
export type Recent = { organizedAt?:number, opening?:string, topicVersion?:number, starred?:boolean, id: string, updated: number, label: string, branch: boolean, parent?:string, thread?:string|null, automatic?:boolean, link?:Link|null, draft: boolean, pending: boolean }
export const empty = (chat: Conversation): Snapshot => ({ chat, text:'', files:[], pending:false })
export function summarize({chat,text,files,pending,partial,citation}: Snapshot): Recent | undefined {
  const configured=!chat.turns.length && !!(chat.settings.system || chat.settings.vcs)
  if (chat.temporary || !(chat.turns.length || chat.expenses?.length || text || citation || files.length || chat.branch || partial || configured)) return
  const fallback=chat.expenses?.length?t('Uso de ferramentas','Tool usage','Uso de herramientas'):configured ? chat.settings.vcs?.name || t('Prompt do sistema','System prompt','Prompt del sistema') : t('Rascunho','Draft','Borrador')
  return { ...(chat.organizedAt && {organizedAt:chat.organizedAt}),topicVersion:2,opening:opening(chat),...(chat.starred && {starred:true}),id:chat.id, updated:chat.updated, label:chat.turns.length || chat.name ? title(chat) :
    text.slice(0,80).trim() || files[0]?.name || fallback, branch:!!chat.branch,
    ...(chat.branch && {parent:chat.branch.parent,thread:chat.branch.thread??null,automatic:automaticVersion(chat),link:versionLink(chat)}),draft:!!(text || citation || files.length || partial || configured), pending }
}
// Keep drafts private to the selected snapshot. A draft on a sibling is
// still protected in storage, but is not the state of this row.
export function sidebarRows(groups:ReturnType<typeof versionGroups<Recent>>){
  return groups.visible.map(row=>{
    const meta=groups.metadata(row.id)
    const label=meta?.label??row.label
    const starred=meta?meta.starred:row.starred
    const branch=!!groups.base(row.id)?.branch
    return row.label===label && starred===row.starred && branch===row.branch
      ? row : {...row,branch,label,starred}
  }).sort((a,b)=>Number(!!b.starred)-Number(!!a.starred))
}

const pointer = 'lume.active.1'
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
export function openWorkspace(blocked: () => void, suffix = '') {
  return new Promise<Workspace>((resolve,reject) => {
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
      resolve(new Workspace(db,suffix))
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

export class Workspace {
  private versions = new Map<string,string>()
  // Inspecting the library must not authorize an older editor to overwrite a newer draft.
  private listedVersions = new Map<string,string>()
  private db: IDBDatabase
  readonly suffix: string
  constructor(db: IDBDatabase, suffix = '') { this.db = db; this.suffix = suffix }
  // A consistent, credential-free snapshot. Unsent drafts never leave this device.
  cloudSnapshot() {
    return transaction(this.db,stores,'readonly',tx => {
      const chats = tx.objectStore('chats').getAll()
      const recent = tx.objectStore('recent').getAll()
      const base = tx.objectStore('drafts').get(['sync','base'])
      const file = tx.objectStore('drafts').get(['sync','file'])
      return () => ({
        chats:(chats.result as Conversation[]).filter(c=>!c.temporary && c.turns.length),
        recent:recent.result as (Recent & {version?:string})[],
        base:(base.result ?? {}) as Record<string,string>,
        file:file.result as string|undefined
      })
    })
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
        if (JSON.stringify(check.result ?? {}) !== JSON.stringify(before.base)) tx.abort()
      }
      const currentFile = drafts.get(['sync','file'])
      currentFile.onsuccess = () => {
        if (currentFile.result !== before.file) tx.abort()
      }
      for (const [id,chat] of changes) {
        const request = recent.get(id)
        request.onsuccess = () => {
          const old = previous.get(id)
          if (!!old !== !!request.result || old?.version !== request.result?.version) { tx.abort(); return }
          if (chat) {
            chats.put(chat)
            const row={...summarize(empty(chat))!,draft:!!old?.draft,pending:!!old?.pending,version:crypto.randomUUID()}
            recent.put(row)
            applied.set(id,row)
          } else if (!old?.draft) {
            applied.delete(id)
            recent.delete(id)
            chats.delete(id)
            drafts.delete([id,'edit'])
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
      return () => (request.result as Recent[]).sort((a,b) => b.updated-a.updated)
    })
    // Old sidebar rows only have a branch flag. Resolve each once without
    // rewriting conversations, draft bodies or revision tokens from other tabs.
    // Backfill opening previews without replacing familiar sidebar titles.
    const missing=rows.filter(row=>row.branch && (row.thread===undefined || !row.parent || row.automatic===undefined || (row.automatic && row.link===undefined)))
    const queue=new Set(missing)
    for(const row of rows){
      if(missing.length>=40)break
      if(row.topicVersion!==2 && !queue.has(row))missing.push(row)
    }
    for(let i=0;i<missing.length;i+=12){
      await transaction(this.db,['recent','chats'],'readwrite',tx=>{
        const index=tx.objectStore('recent')
        for(const row of missing.slice(i,i+12)){
          const current=index.get(row.id)
          current.onsuccess=()=>{
            if(!current.result)return
            if(current.result.topicVersion===2 && (!current.result.branch || (current.result.parent && current.result.thread!==undefined && current.result.link!==undefined))){
              row.opening=current.result.opening
              row.topicVersion=2
              row.parent=current.result.parent
              row.thread=current.result.thread
              row.automatic=current.result.automatic
              row.link=current.result.link
              return
            }
            const chat=tx.objectStore('chats').get(row.id)
            chat.onsuccess=()=>{
              if(!chat.result)return
              const entry=current.result
              if(entry.branch){
                row.parent=entry.parent=chat.result.branch?.parent
                row.thread=entry.thread=chat.result.branch?.thread??null
                row.automatic=entry.automatic=automaticVersion(chat.result)
                row.link=entry.link=versionLink(chat.result)
              }
              row.opening=entry.opening=opening(chat.result)
              row.topicVersion=entry.topicVersion=2
              index.put(entry)
            }
          }
        }
        return ()=>undefined
      })
    }
    return rows
  }
  list() {
    // Retain text and filenames only. Keep attachment bodies, tool output and system prompts
    // out of the library, and load the full conversation on selection or comparison.
    const message = ({text,files}: ListedMessage) => ({text,files:files?.map(({name}) => ({name}))})
    return transaction(this.db,['chats','recent'],'readonly',tx => {
      const entries: HistoryEntry[] = []
      const index = tx.objectStore('recent').getAll()
      const scan = tx.objectStore('chats').openCursor()
      scan.onsuccess = () => {
        const cursor = scan.result
        if (!cursor) return
        const {id,name,autoTitle,folder,updated,temporary,branch,turns,starred,organizedAt}: Conversation = cursor.value
        entries.push({id,name,...(organizedAt && {organizedAt}),...(autoTitle && {autoTitle}),folder,updated,temporary,branch,starred,
          turns:turns.map(t => ({ prompt:message(t.prompt),answer:message(t.answer),
            favoritePrompt:t.favoritePrompt, favoriteAnswer:t.favoriteAnswer })) })
        cursor.continue()
      }
      return () => {
        const rows = new Map((index.result as (Recent & {version?:string})[]).map(row => [row.id,row]))
        this.listedVersions.clear()
        for (const entry of entries) {
          const row = rows.get(entry.id)
          if (!row) continue
          this.listedVersions.set(entry.id,row.version ?? 'legacy')
          if (!entry.turns.length) entry.draftTitle = row.label
          else if(!entry.name && row.label)entry.autoTitle=row.label
          entry.updated = row.updated
        }
        return organizedHistory(entries).sort((a,b) => b.updated-a.updated)
      }
    })
  }
  previewTurn(id:string,index:number){
    // A preview never updates the revision guard, active chat, settings or draft.
    return transaction(this.db,['chats'],'readonly',tx=>{
      const request=tx.objectStore('chats').get(id)
      return ()=>{
        const chat:Conversation|undefined=request.result
        return chat && !chat.temporary && chat.id===id ? chat.turns[index] : undefined
      }
    })
  }
  read(id: string) {
    return transaction(this.db,stores,'readonly',tx => {
      const row = tx.objectStore('recent').get(id)
      const chat = tx.objectStore('chats').get(id)
      const draft = tx.objectStore('drafts').get(id)
      const files = tx.objectStore('drafts').get([id,'files'])
      const edit = tx.objectStore('drafts').get([id,'edit'])
      return (): Snapshot | undefined => {
        const value: Conversation | undefined = chat.result ?? draft.result?.blank
        if (!value || value.temporary || id !== value.id) return
        if (row.result) this.versions.set(id,row.result.version ?? 'legacy')
        else this.versions.delete(id)
        const settings = restoreSettings(value.settings)
        if (settings.provider !== value.settings.provider) throw new Error('Modelo indisponível.')
        return { chat:{ ...value, settings }, text:joinDraft(edit.result?.text??'',draft.result?.text??''), pending:!!(draft.result?.pending||edit.result),
          ...(draft.result?.citation ? {citation:draft.result.citation} : {}), partial:joinDraft(draft.result?.partial??'',edit.result?.partial??'')||undefined, files:files.result ?? [] }
      }
    })
  }
  async start(defaults: Settings) {
    const recent = await this.recent()
    const pointer=activeId(this.suffix)
    const groups=versionGroups(recent)
    const current=recent.find(c=>c.id===pointer)
    const id = current?.thread && !current.link && !current.draft
      ? groups.head(current.id)?.id : pointer ?? groups.visible[0]?.id
    const state = id ? await this.read(id) : undefined
    return { state:state ?? empty(conversation(defaults)), recent, db:this }
  }
  private write(id: string, source: 'editor' | 'library',
    run: (tx: IDBTransaction, row: IDBRequest<Recent | undefined>) => () => void) {
    let conflict = false
    return transaction(this.db,stores,'readwrite',tx => {
      // Check and write within one transaction. Abort all queued changes on a stale tab.
      const guard = tx.objectStore('recent').get(id)
      guard.onsuccess = () => {
        const found = guard.result ? guard.result.version ?? 'legacy' : undefined
        const listed = source === 'library' ? this.listedVersions.get(id) : undefined
        if (found !== (listed ?? this.versions.get(id))) {
          conflict = true
          tx.abort()
        }
      }
      return run(tx,guard)
    }).catch(error => {
      if (conflict) throw new WorkspaceConflict('Alteração em outra aba.')
      throw error
    })
  }
  save(state: Snapshot, previous?: Snapshot) {
    const { chat, text, files, pending, partial } = state
    if (chat.temporary) throw new Error('Conversa temporária.')
    const row = summarize(state)
    const id = chat.id
    const version = crypto.randomUUID()
    return this.write(id,'editor',tx => {
      const drafts = tx.objectStore('drafts')
      const chats = tx.objectStore('chats')
      const recent = tx.objectStore('recent')
      // A changed question is recoverable on interruption but stays out of
      // shared history until the replacement has a complete response.
      if(state.edit)drafts.put(state.edit,[id,'edit'])
      else drafts.delete([id,'edit'])
      if((chat.branch?.change==='prompt'||chat.branch?.change==='answer') && !previous){
        const parentKey=[chat.branch.parent,'edit']
        const recovery=drafts.get(parentKey)
        recovery.onsuccess=()=>{if(recovery.result?.id===id)drafts.delete(parentKey)}
      }
      // Only the small draft and sidebar entry change during typing.
      if (!row) {
        chats.delete(id)
        recent.delete(id)
        drafts.put({ blank:{...chat,settings:storedSettings(chat.settings)} },id)
      } else {
        if (chat !== previous?.chat || !summarize(previous)) {
          chats.put({ ...chat, settings:storedSettings(chat.settings) })
        }
        recent.put({ ...row, updated:Date.now(), version })
        if (row.draft) drafts.put({text,pending,partial,citation:state.citation},id)
        else drafts.delete(id)
      }
      if (files !== previous?.files) {
        if (files.length) drafts.put(files,[id,'files'])
        else drafts.delete([id,'files'])
      }
      return () => {
        this.listedVersions.delete(id)
        if (row) this.versions.set(id,version)
        else this.versions.delete(id)
      }
    })
  }
  card(id:string) {
    return transaction(this.db,['chats','recent'],'readonly',tx=>{
      const row=tx.objectStore('recent').get(id)
      const chat=tx.objectStore('chats').get(id)
      return ():HistoryEntry=>{
        if(!row.result || !chat.result)throw new WorkspaceConflict()
        this.listedVersions.set(id,row.result.version ?? 'legacy')
        const {name,autoTitle,updated,branch,folder,temporary,turns,starred}:Conversation=chat.result
        return {id,name,autoTitle:row.result.label||autoTitle,updated,branch,folder,temporary,turns:turns.slice(0,5),starred,draftTitle:row.result.label}
      }
    })
  }
  organize(chat: HistoryEntry) {
    const version = crypto.randomUUID()
    return this.write(chat.id,'library',(tx,request) => {
      const recent = tx.objectStore('recent')
      const get = tx.objectStore('chats').get(chat.id)
      get.onsuccess = () => {
        if (!request.result || !get.result) { tx.abort(); return }
        recent.put({ ...request.result,...(chat.organizedAt && {organizedAt:chat.organizedAt}),label:title(chat),starred:chat.starred,version })
        tx.objectStore('chats').put({...get.result,...(chat.organizedAt && {organizedAt:chat.organizedAt}),folder:chat.folder,name:chat.name,...(chat.starred!==undefined && {starred:chat.starred})})
      }
      return () => { this.listedVersions.set(chat.id,version) }
    })
  }
  discardEmpty(id: string) {
    return transaction(this.db,['drafts'],'readwrite',tx => {
      const drafts = tx.objectStore('drafts')
      const request = drafts.get(id)
      request.onsuccess = () => { if (request.result?.blank) drafts.delete(id) }
      return () => undefined
    })
  }
  remove(id: string) {
    return this.write(id,'library',tx => {
      for (const name of stores) tx.objectStore(name).delete(id)
      tx.objectStore('drafts').delete([id,'files'])
      tx.objectStore('drafts').delete([id,'edit'])
      return () => { this.versions.delete(id); this.listedVersions.delete(id) }
    })
  }
}
