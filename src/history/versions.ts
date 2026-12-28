import {foldLatin} from '../platform/native.ts'
import {logic} from '../platform/logic.ts'
import type { Message } from '../../shared/types.ts'
import { automaticTitle, conversation, generations, isPlaceholder, newAnswer, title, type Generation, type Conversation, type HistoryEntry, type Turn } from '../chat/chat.ts'

export {fold} from './fold.ts'
export type Side = 'prompt' | 'answer'
export type Location = { index: number, side: Side, version?:boolean }
export type Folder = { id: string, parent?: string, name: string, project?: {vcs:string,notes:string} }
export type Match = Location & { chat: HistoryEntry, snippet: string }
export type SearchField = 'all'|'title'|'prompt'|'answer'
type TreeRow = {chat:HistoryEntry,level:number,rails:boolean[]}
type RecordRow = Pick<HistoryEntry,'id'|'updated'|'branch'|'organizedAt'|'turns'> | {
  organizedAt?:number, draft?:boolean, link?:{parent:string}|null, starred?:boolean,
  id:string, updated:number, branch:boolean, automatic?:boolean, thread?:string|null
}

// Shared chat factories and text normalization retain their original contracts.
const host={automaticTitle,conversation,generations,newAnswer,title,foldLatin}

export function automaticVersion(chat:Pick<Conversation,'branch'>) {
  return logic().automatic_version(chat)
}

// Slots preserve JS string identity (including unpaired UTF-16 code units).
// Zero represents an absent field. The Rust graph owns all grouping decisions.
// A repeated view can reuse numeric labels, never decisions about rows.
// Read every field again. Rebuild the table when a shrinking or frequently
// mutated list has accumulated more labels than its live fields can use.
const dictionaries=new WeakMap<readonly RecordRow[],Map<string,number>>()
function slots(list:readonly RecordRow[]){
  const previous=dictionaries.get(list)
  const ids=previous && previous.size<=4*(list.length+1)?previous:new Map<string,number>()
  if(ids!==previous)dictionaries.set(list,ids)
  function intern(id:string){
    let slot=ids.get(id)
    if(slot===undefined)ids.set(id,slot=ids.size+1)
    return slot
  }
  return {ids,intern}
}

// See versions.rs for the layout. Only read the two possible turn positions,
// never serialize their contents or retain the input array in a reusable cache.
function columns(list:readonly RecordRow[],mode:'groups'|'tree'|'metadata',key=list){
  const metadata=mode==='metadata'
  const {ids,intern}=slots(key)
  const width=metadata?4:8
  const data=new Float64Array(width*list.length)
  for(let i=0;i<list.length;i++){
    const row=list[i],b=row.branch,offset=width*i
    data[offset]=intern(row.id)
    data[offset+3]=row.organizedAt??0
    if(!metadata)data[offset+4]=row.updated
    if('turns' in row){
      if(!b || typeof b==='boolean')continue
      if(typeof b.thread==='string' && b.thread)data[offset+1]=intern(b.thread)
      let flags=b.manual==null?1:b.manual?2:4
      if(!metadata){
        if(typeof b.parent==='string')data[offset+5]=intern(b.parent)
        if(mode==='tree' && b.root!=null)data[offset+6]=intern(b.root)
        data[offset+7]=typeof b.at==='number'?b.at:NaN
        flags|=(b.change==='prompt'?8:b.change==='answer'?16:0) | (b.fresh?32:0) |
          (row.turns?.[0]?64:0) | (typeof b.at==='number' && row.turns?.[b.at]?128:0)
      }
      data[offset+2]=flags
    }else{
      if(typeof row.thread==='string' && row.thread)data[offset+1]=intern(row.thread)
      if(!metadata && row.thread && row.link)data[offset+5]=intern(row.link.parent)
      data[offset+2]=256 | (row.automatic?512:0) | (row.link?1024:0) | (row.draft?2048:0) | (b?4096:0) | (row.starred?8192:0)
    }
  }
  return {ids,data}
}

export function versionSnapshot<T extends RecordRow>(list:readonly T[],active?:string){
  const {ids,data}=columns(list,'groups')
  const snapshot=list.slice()
  const groups=logic().version_groups(snapshot,ids,data,active)
  return {
    native:groups,
    snapshot,
    head:(id:string):T|undefined=>groups.head(id),
    base:(id:string):T|undefined=>groups.base(id),
    metadata:(id:string):T|undefined=>groups.metadata(id),
    multiple:(id:string)=>groups.multiple(id),
    hasDraft:(id:string)=>groups.has_draft(id),
  }
}

export function versionGroups<T extends RecordRow>(list:readonly T[],active?:string){
  const view=versionSnapshot(list,active)
  const indices=view.native.visible_indices()
  const visible=new Array<T>(indices.length)
  for(let i=0;i<indices.length;i++)visible[i]=list[indices[i]]
  return {...view,visible}
}

export function organizedHistory(list:HistoryEntry[]):HistoryEntry[]{
  const {ids,data}=columns(list,'metadata')
  const sources=logic().organized_history(list,ids.size,data)
  const out=list.slice()
  for(let i=0;i<sources.length;i+=2){
    const row=list[sources[i]],source=list[sources[i+1]]
    // Original topics are display-only. Only explicit organization shares
    // user metadata (name, folder and star) between snapshots.
    if(!source.organizedAt || source.organizedAt<0){
      if(!row.name && !source.name && row.turns.length && source.turns.length){
        const autoTitle=automaticTitle(source)
        if(autoTitle && row.autoTitle!==autoTitle)out[sources[i]]={...row,autoTitle}
      }
      continue
    }
    const autoTitle=isPlaceholder(source.autoTitle)?row.autoTitle:source.autoTitle??row.autoTitle
    if(row!==source)out[sources[i]]={...row,name:source.name,autoTitle,
      starred:source.starred,folder:source.folder,organizedAt:source.organizedAt}
  }
  return out
}

// Expanded trees and lineage need only the raw edges, without version data.
function edges(entries:HistoryEntry[],key:HistoryEntry[]){
  const {ids,intern}=slots(key)
  const data=new Float64Array(4*entries.length)
  for(let i=0;i<entries.length;i++){
    const row=entries[i],branch=row.branch
    data[4*i]=intern(row.id)
    if(branch){
      data[4*i+1]=intern(branch.parent)
      if(branch.root!=null)data[4*i+2]=intern(branch.root)
    }
    data[4*i+3]=row.organizedAt??0
  }
  return {ids,data}
}

function treeRows(active:Conversation,list:HistoryEntry[],lineage:false,expanded:boolean):Array<TreeRow & {branch:HistoryEntry['branch']}>
function treeRows(active:Conversation,list:HistoryEntry[],lineage:true,expanded:true):TreeRow[]
function treeRows(active:Conversation,list:HistoryEntry[],lineage:boolean,expanded:boolean){
  const entries=list.slice()
  entries.push(active)
  const {ids,data}=expanded?edges(entries,list):columns(entries,'tree',list)
  const order=logic().branch_tree(entries,ids.size,data,ids.get('')??0,lineage,expanded)
  // Rust returns the selected metadata index followed by row, level, rails
  // and (only for a collapsed tree) the base and projected parent indices.
  const current=entries[order[0]]
  if(current)entries[list.length]={...active,name:current.name,autoTitle:current.autoTitle,
    starred:current.starred,organizedAt:current.organizedAt}
  const stride=expanded?3:5
  const rows=new Array<TreeRow & {branch?:HistoryEntry['branch']}>((order.length-1)/stride)
  for(let i=1,j=0;i<order.length;i+=stride,j++){
    const chat=entries[order[i]], level=order[i+1], mask=order[i+2]
    const rails=new Array<boolean>(Math.min(level,8))
    for(let bit=0;bit<rails.length;bit++)rails[rails.length-1-bit]=!!(mask & (1<<bit))
    if(lineage)rows[j]={chat,level,rails}
    else if(expanded)rows[j]={chat,level,rails,branch:chat.branch}
    else{
      const branch=entries[order[i+3]]?.branch
      rows[j]={chat,level,rails,branch:branch && {...branch,parent:entries[order[i+4]]?.id??branch.parent}}
    }
  }
  return rows
}

export function branchTree(active:Conversation,list:HistoryEntry[],includeVersions=false){
  return treeRows(active,list,false,includeVersions)
}

export function lineage(active:Conversation,list:HistoryEntry[]):TreeRow[]{
  return treeRows(active,list,true,true)
}

export function fork(chat: Conversation, at: number, kind: string, keep = at + 1, manual=false): Conversation {
  return logic().fork_chat(host,chat,at,kind,keep,manual)
}

export function revisionBranch(chat:Conversation,at:number,kind:string,side:Side,keep:number):Conversation {
  return logic().revision_branch(host,chat,at,kind,side,keep)
}

export function editAnswer(chat:Conversation,at:number,text:string,partial:boolean,revisions:Generation[]=[]):Conversation {
  return logic().edit_answer(host,chat,at,text,partial,revisions)
}

export function rewritePrompt(turn:Turn,text:string,start:number,end:number,instruction:string):Message {
  return logic().rewrite_prompt(turn,text,start,end,instruction)
}

export function spliceText(text:string,start:number,end:number,replacement:string):string {
  return logic().splice_text(text,start,end,replacement)
}

export function folderPath(folders:Folder[],id?:string):Folder[] {
  return logic().folder_path(folders,id)
}

export interface IndexedDocument extends Location {
  chat: HistoryEntry
  text: string
  favorite: boolean
}

// A worker needs text only. Resolve object references lazily for ranked
// hits, keeping the Rust position table scoped to this immutable list.
export function prepareSearch(list:HistoryEntry[]){
  const lengths=new Uint32Array(list.length)
  let count=0
  for(let i=0;i<list.length;i++){
    lengths[i]=list[i].turns.length
    count+=lengths[i]
  }
  const facts=new Uint8Array(count)
  let index=0
  for(const chat of list)for(const turn of chat.turns){
    facts[index++]=(turn.prompt.text?1:0)|(turn.answer.text?2:0)|
      (turn.favoritePrompt?4:0)|(turn.favoriteAnswer?8:0)
  }
  const positions=logic().search_positions(lengths,facts)
  const texts=new Array<string>(positions.length/3)
  for(let j=0;j<texts.length;j++){
    const offset=j*3,chat=list[positions[offset]],bits=positions[offset+2]
    texts[j]=bits&4?title(chat):chat.turns[positions[offset+1]][bits&1?'answer':'prompt'].text
  }
  function read(id:number):IndexedDocument|undefined{
    if(!Number.isInteger(id) || id<0 || id>=texts.length)return
    const offset=id*3,at=positions[offset+1],bits=positions[offset+2]
    return {chat:list[positions[offset]],index:at===0xffffffff?-1:at,
      side:bits&1?'answer':'prompt',text:texts[id],favorite:!!(bits&2)}
  }
  return {texts,read,positions,list}
}

export function searchDocuments(list:HistoryEntry[]):IndexedDocument[] {
  const {texts,read}=prepareSearch(list)
  return texts.map((_,id)=>read(id)!)
}

export function rankedHits(docs:IndexedDocument[]|ReturnType<typeof prepareSearch>,ids:Uint32Array,scope:Set<string>,term:string,
  favorites:boolean,limit:number):Match[] {
  const read=Array.isArray(docs)?(id:number)=>docs[id]:docs.read
  return logic().ranked_hits(foldLatin,read,ids,scope,term,favorites,limit)
}

// Reuse the same visibility mask for each keystroke. Bit 0 means in scope,
// bit 1 marks starred conversations (individual stars live in positions).
export function searchScope(list:HistoryEntry[],scope:HistoryEntry[]){
  const allowed=new Set(scope.map(chat=>chat.id))
  const mask=Uint8Array.from(list,chat=>allowed.has(chat.id)?(chat.starred?3:1):0)
  return {allowed,mask,all:scope===list}
}

export function searchPage(docs:ReturnType<typeof prepareSearch>,ids:Uint32Array,scope:ReturnType<typeof searchScope>,
  term:string,favorites:boolean,limit:number,field:SearchField,recent:boolean):Match[] {
  if(!ids.length || limit<=0)return []
  // The ordinary first page only reads a few hits. Avoid copying the full
  // index unless a filter can reject arbitrarily many rows or reorder them.
  if(!recent && field==='all' && scope.all && !favorites)
    return rankedHits(docs,ids,scope.allowed,term,false,limit)
  const page=logic().search_page(docs.positions,ids,scope.mask,field,favorites,recent,limit)
  return rankedHits(docs,page,scope.allowed,term,false,limit)
}

export function searchMessages(list:HistoryEntry[],query:string,favorites:boolean,limit:number,field:SearchField='all'):Match[] {
  return logic().search_messages(host,list,query,favorites,limit,field)
}
