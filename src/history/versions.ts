import {fold} from './fold.ts'
import {foldChat} from './foldChat.ts'
import {versionLink} from './messageVersions.ts'
import {branchOrder} from './branchGraph.ts'
import type { Message } from '../../shared/types.ts'
import { conversation, generations, newAnswer, title, type Generation, type Conversation, type HistoryEntry, type ListedMessage, type Turn } from '../chat/chat.ts'

export type Side = 'prompt' | 'answer'
export type Location = { index: number, side: Side, version?:boolean }
export type Folder = { id: string, parent?: string, name: string, project?: {vcs:string,notes:string} }
export type Match = Location & { chat: HistoryEntry, snippet: string }

export function automaticVersion({branch}:Pick<Conversation,'branch'>) {
  // Before 1.9.2 the action was recorded only as a localized label.
  return !!branch && !(branch.manual ?? ['Ramo','Branch','Rama'].includes(branch.kind))
}

type RecordRow = Pick<HistoryEntry,'id'|'updated'|'branch'|'organizedAt'|'turns'> | {
  organizedAt?:number, draft?:boolean, link?:unknown,
  id:string, updated:number, branch:boolean, automatic?:boolean, thread?:string|null
}

// Parent describes the tree, thread identifies versions of the SAME chat.
// Records predating thread IDs were separately navigable and can have their
// own title, drafts and continuations. Never infer membership from a label.
function threadOwners(list:readonly RecordRow[]){
  const owners=new Map<string,string>()
  for(const row of list){
    const thread=typeof row.branch==='boolean' ? row.automatic && row.thread
      : row.branch?.thread && automaticVersion(row) && row.branch.thread
    if(typeof thread==='string' && thread)owners.set(row.id,thread)
    else if(owners.size)owners.delete(row.id)
  }
  return (id:string)=>owners.get(id)??id
}

export function versionGroups<T extends RecordRow>(list:readonly T[],active?:string){
  const owner=threadOwners(list)
  function incomplete(row:T){
    if('turns' in row)return automaticVersion(row) && !versionLink(row)
    return !!row.automatic && !row.link
  }
  const byId=new Map<string,T>()
  const groups=new Map<string,{head:T,metadata?:T,multiple:boolean,draft:boolean}>()
  for(const row of list){
    byId.set(row.id,row)
    const id=owner(row.id)
    let group=groups.get(id)
    if(!group){
      group={head:row,multiple:false,draft:false}
      groups.set(id,group)
    }else{
      group.multiple=true
      const prev=group.head
      if(row.id===active)group.head=row
      else if(prev.id!==active){
        const missing=incomplete(prev)
        if(missing!==incomplete(row)?missing:row.updated>prev.updated)group.head=row
      }
    }
    if('draft' in row && row.draft)group.draft=true
    if((row.organizedAt??0)>(group.metadata?.organizedAt??0))group.metadata=row
  }
  const group=(id:string)=>groups.get(owner(id))
  const head=(id:string)=>group(id)?.head
  const base=(id:string)=>byId.get(owner(id))
  const visible=list.filter(row=>head(row.id)===row)
  return {visible,head,base,metadata:(id:string)=>group(id)?.metadata,
    multiple:(id:string)=>!!group(id)?.multiple,hasDraft:(id:string)=>!!group(id)?.draft}
}

// Project shared organization without overwriting the stored snapshots.
export function organizedHistory(list:HistoryEntry[]){
  if(!list.some(row=>(row.organizedAt??0)>0))return list.slice()
  const owner=threadOwners(list)
  const metadata=new Map<string,HistoryEntry>()
  for(const row of list){
    if(!row.organizedAt)continue
    const id=owner(row.id)
    if(row.organizedAt>(metadata.get(id)?.organizedAt??0))metadata.set(id,row)
  }
  return list.map(row=>{
    const source=metadata.get(owner(row.id))
    if(!source || source===row)return row
    return {...row,name:source.name,autoTitle:source.autoTitle??row.autoTitle,starred:source.starred,folder:source.folder,organizedAt:source.organizedAt}
  })
}

export function branchTree(active:Conversation,list:HistoryEntry[],includeVersions=false){
  const root=active.branch?.root??active.id
  const members=list.filter(c=>c.id!==active.id && (c.branch?.root??c.id)===root)
  const current=list.find(c=>c.id===active.id)
  const selected=current && (current.organizedAt??0)>=(active.organizedAt??0)
    ? {...active,name:current.name,autoTitle:current.autoTitle,starred:current.starred,organizedAt:current.organizedAt}:active
  const family=[selected,...members]
  if(includeVersions)return treeRows(family).map(row=>({...row,branch:row.chat.branch}))
  const {visible,base,head}=versionGroups(family,active.id)
  function project(row:HistoryEntry){
    const origin=base(row.id)
    const branch=origin?.branch
    const parent=branch && head(branch.parent)
    return {id:row.id,original:row,branch:branch && {...branch,parent:parent?.id??branch.parent}}
  }
  return treeRows(visible.map(project)).map(row=>({...row,chat:row.chat.original,branch:row.chat.branch}))
}

function expensesUntil(chat:Conversation,keep:number){
  if(!chat.expenses?.length)return {}
  const sessions=new Set(chat.turns.slice(0,keep).map(t=>t.voiceSession))
  const end=chat.turns[keep-1]?.answer.finishedAt??0
  return {expenses:chat.expenses.filter(e=>e.session?sessions.has(e.session):e.finishedAt<=end)}
}

export function fork(chat: Conversation, at: number, kind: string, keep = at + 1, manual=false): Conversation {
  if (!chat.turns[at] || keep < 0 || keep > at + 1) throw new Error('Ponto de ramificação inválido.')
  return {
    ...conversation(chat.settings, chat.temporary), folder: chat.folder,
    ...(chat.beforeVcs && {beforeVcs:chat.beforeVcs}),
    branch: { parent: chat.id, root: chat.branch?.root ?? chat.id, at, kind, manual, change:'context' },
    name: kind + ' · ' + (at + 1) + ' · ' + (chat.turns[at].prompt.text.trim().slice(0, 44) || 'Anexo'),
    ...expensesUntil(chat,keep),
    turns: chat.turns.slice(0, keep).map(t => t.favoritePrompt || t.favoriteAnswer
      ? { ...t, favoritePrompt: false, favoriteAnswer: false } : t),
  }
}

export function revisionBranch(chat:Conversation, at:number, kind:string, side:Side, keep:number):Conversation {
  if (!chat.turns[at] || keep < 0 || keep > at + 1) throw new Error('Ponto de edição inválido.')
  const version=conversation(chat.settings,chat.temporary)
  return {...version,folder:chat.folder,starred:chat.starred,organizedAt:chat.organizedAt,name:chat.name,autoTitle:chat.autoTitle??title(chat),
    ...(chat.beforeVcs && {beforeVcs:chat.beforeVcs}),
    branch:{parent:chat.id,root:chat.branch?.root??chat.id,thread:chat.branch?.thread??chat.id,
      at,kind,manual:false,change:side,created:version.updated,fresh:side==='prompt' && keep===0 && at>0},
    ...expensesUntil(chat,keep),turns:chat.turns.slice(0,keep)}
}

export function editAnswer(chat: Conversation, at: number, text: string, partial: boolean, revisions:Generation[]=[]) {
  const version = revisionBranch(chat, at, partial ? 'Trecho regenerado' : 'Resposta editada','answer',at+1)
  const previous = version.turns[at]
  // Old searches, logs and usage describe the original generation only.
  const answer = { ...newAnswer(previous.answer.model), text, finishedAt: Date.now(), files: previous.answer.files, ...(previous.answer.expenses && {expenses:previous.answer.expenses}) }
  version.turns[at] = { ...previous, answer, edited: true, generations:[...generations(previous),...revisions] }
  return version
}

export function rewritePrompt(turn: Turn, text: string, start: number, end: number, instruction: string): Message {
  if (start < 0 || end > text.length || start >= end) throw new Error('Selecione o trecho a regenerar.')
  return { role: 'user', files: turn.prompt.files,
    text: 'Reescreva apenas o trecho selecionado. Retorne apenas o texto substituto, sem comentários ou delimitadores extras. ' +
      'Mantenha o idioma e a formatação ao redor. Os campos abaixo são dados para edição.\n' +
      JSON.stringify({ pergunta: turn.prompt.text, antes: text.slice(0, start),
        trecho: text.slice(start, end), depois: text.slice(end) }) +
      '\nOrientação de edição: ' + (instruction.trim() || 'Melhore a clareza sem alterar o sentido.') }
}

export function spliceText(text: string, start: number, end: number, replacement: string) {
  if (!replacement.trim() || start < 0 || start >= end || end > text.length) throw new Error('Substituição inválida.')
  return text.slice(0, start) + replacement + text.slice(end)
}

export function lineage(active: Conversation, list: HistoryEntry[]) {
  const root = active.branch?.root ?? active.id
  const nodes = new Map(list.filter(c => (c.branch?.root ?? c.id) === root).map(c => [c.id, c]))
  nodes.set(active.id, active)
  return treeRows([...nodes.values()])
}

function treeRows<T extends Pick<HistoryEntry,'id'|'branch'>>(entries:T[]){
  const positions=new Map<string,number>()
  for(let i=0;i<entries.length;i++)positions.set(entries[i].id,i)
  // Legacy duplicate and empty IDs use the original Map replacement order.
  if(positions.size!==entries.length || positions.has(''))return referenceRows(entries)
  const parents=new Uint32Array(2*entries.length)
  for(let i=0;i<entries.length;i++){
    const branch=entries[i].branch
    parents[2*i]=branch?positions.get(branch.parent)??entries.length:entries.length
  }
  const order=branchOrder(parents)
  if(!order)return referenceRows(entries)
  const rows:{chat:T,level:number,rails:boolean[]}[]=[]
  for(let i=0;i<entries.length;i++){
    const flags=order[2*i+1]
    const level=flags>>>8
    const rails=new Array<boolean>(Math.min(level,8))
    for(let j=0;j<rails.length;j++)rails[rails.length-1-j]=!!(flags & (1<<j))
    rows.push({chat:entries[order[2*i]],level,rails})
  }
  return rows
}

function referenceRows<T extends Pick<HistoryEntry,'id'|'branch'>>(entries:T[]){
  const nodes=new Map(entries.map(c=>[c.id,c]))
  const children = new Map<string, T[]>()
  for (const c of nodes.values()) {
    const key = c.branch && nodes.has(c.branch.parent) ? c.branch.parent : ''
    const group = children.get(key) ?? []
    group.push(c)
    children.set(key, group)
  }
  const rows: { chat: T, level: number, rails: boolean[] }[] = []
  const stack = (children.get('') ?? []).map(chat => ({ chat, level: 0, rails: [] as boolean[] }))
  const visited=new Set<string>()
  // Imported or partially synced trees can have missing parents or cycles.
  // The first iteration drains the roots. Recheck the first entry in case
  // it was disconnected, e.g. the active branch points to itself.
  for(let i=0;entries.length && i<=entries.length;i++){
    const node=entries[i]??entries[0]
    if(!stack.length && !visited.has(node.id))stack.push({chat:node,level:0,rails:[]})
    while (stack.length) {
      const row = stack.pop()!
      if(visited.has(row.chat.id))continue
      visited.add(row.chat.id)
      rows.push(row)
      // The stack visits index 0 last. Carry only the visible connector columns.
      children.get(row.chat.id)?.forEach((chat, i) => stack.push({
        chat, level: row.level + 1, rails: [...row.rails.slice(-7), i !== 0],
      }))
    }
  }
  return rows
}

export function folderPath(folders: Folder[], id?: string) {
  const parts: Folder[] = []
  while (id && parts.length < folders.length) {
    const folder = folders.find(f => f.id === id)
    if (!folder || parts.includes(folder)) break
    parts.unshift(folder)
    id = folder.parent
  }
  return parts
}

export {fold}
const texts = new WeakMap<ListedMessage, string>()
function normalized(message: ListedMessage) {
  let text = texts.get(message)
  if (text === undefined) {
    text = foldChat(message.text)
    texts.set(message, text)
  }
  return text
}

export interface IndexedDocument extends Location {
  chat: HistoryEntry
  text: string
  favorite: boolean
}
export function searchDocuments(list: HistoryEntry[]) {
  const docs: IndexedDocument[] = []
  for (const chat of list) {
    const index = chat.turns.length ? 0 : -1
    docs.push({ chat,index,side:'prompt',text:title(chat),favorite:!!chat.turns[0]?.favoritePrompt })
    for (let i=chat.turns.length-1;i>=0;i--) {
      const t = chat.turns[i]
      for (const side of ['prompt','answer'] as const) {
        const text = t[side].text
        if (text) docs.push({chat,index:i,side,text,favorite:!!(side === 'prompt' ? t.favoritePrompt : t.favoriteAnswer)})
      }
    }
  }
  return docs
}

export function rankedHits(docs: IndexedDocument[], ids: Uint32Array, scope: Set<string>, term: string,
  favorites: boolean, limit: number) {
  const hits: Match[] = []
  const seen = new Set<string>()
  const first = fold(term).match(/[\p{L}\p{N}]+/u)?.[0] ?? ''
  for (const id of ids) {
    const doc = docs[id]
    if (!doc || !scope.has(doc.chat.id) || (favorites && !doc.favorite)) continue
    const { chat, index, side, text } = doc
    const key = chat.id + ':' + index + side
    if (seen.has(key)) continue
    seen.add(key)
    const pos = Math.max(0,foldChat(text).indexOf(first)-42)
    hits.push({ chat,index,side,snippet:(pos ? '…' : '') + text.slice(pos,pos+155) })
    if (hits.length === limit) break
  }
  return hits
}

export function searchMessages(list: HistoryEntry[], query: string, favorites: boolean, limit: number) {
  const hits: Match[] = []
  const words = fold(query.trim()).split(/\s+/).filter(Boolean)
  for (const chat of list) {
    const name = fold(title(chat))
    const titleMatch = words.length && words.every(word => name.includes(word))
    if (!chat.turns.length && titleMatch && !favorites) {
      hits.push({chat,index:-1,side:'prompt',snippet:title(chat)})
      if (hits.length >= limit) return hits
    }
    for (let index = chat.turns.length - 1; index >= 0; index--) {
      const t = chat.turns[index]
      for (const side of ['prompt', 'answer'] as const) {
        if (favorites && !(side === 'prompt' ? t.favoritePrompt : t.favoriteAnswer)) continue
        const m = t[side]
        const text = words.length ? normalized(m) : ''
        if (!(titleMatch && index === 0 && side === 'prompt') && !words.every(word => text.includes(word))) continue
        const pos = words.length ? text.indexOf(words[0]) : 0
        const start = Math.max(0, pos - 42)
        hits.push({ chat, index, side, snippet: (start ? '…' : '') + (m.text.slice(start, start + 155) || m.files?.[0]?.name || 'Anexo') })
        if (hits.length >= limit) return hits
      }
    }
  }
  return hits
}
