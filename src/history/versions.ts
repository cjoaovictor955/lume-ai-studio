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

function branchFlag(manual?:boolean){
  return manual==null?1:manual?2:4
}

// A listing reads only the owner, thread, inheritance facts and timestamp.
// Keep this four-cell path independent of tree navigation and turn lookup.
function organizationColumns(list:readonly HistoryEntry[]){
  const {HistoryFact:f}=logic()
  const {ids,intern}=slots(list)
  const data=new Float64Array(4*list.length)
  for(let i=0;i<list.length;i++){
    const row=list[i],b=row.branch,at=row.organizedAt,offset=4*i
    data[offset]=intern(row.id)
    let flags=row.name?f.Named:row.turns?.length?f.HasTurns:0
    if(b){
      if(typeof b.thread==='string' && b.thread)data[offset+1]=intern(b.thread)
      flags|=branchFlag(b.manual)
    }
    // Imported timestamps can be textual. Keep their truth value separate
    // from the numeric value used to select an owner in the index.
    if(at && !(at<0)){
      if(typeof at!=='number')flags|=f.LegacyOrganization
      if(row.autoTitle!=null && !isPlaceholder(row.autoTitle))flags|=f.HasTitle
    }
    data[offset+2]=flags
    data[offset+3]=at??0
  }
  return {ids,data}
}

// See versions.rs for the layout. Only read the two possible turn positions,
// never serialize their contents or retain the input array in a reusable cache.
function columns(list:readonly RecordRow[],mode:'groups'|'tree'|'edges',key=list){
  const {ids,intern}=slots(key)
  const width=mode==='edges'?4:8
  const data=new Float64Array(width*list.length)
  for(let i=0;i<list.length;i++){
    const row=list[i],b=row.branch,offset=width*i
    data[offset]=intern(row.id)
    data[offset+3]=row.organizedAt??0
    if(mode==='edges'){
      if(b && typeof b!=='boolean'){
        data[offset+1]=intern(b.parent)
        if(b.root!=null)data[offset+2]=intern(b.root)
      }
      continue
    }
    data[offset+4]=row.updated
    if('turns' in row){
      if(!b || typeof b==='boolean')continue
      if(typeof b.thread==='string' && b.thread)data[offset+1]=intern(b.thread)
      if(typeof b.parent==='string')data[offset+5]=intern(b.parent)
      if(mode==='tree' && b.root!=null)data[offset+6]=intern(b.root)
      data[offset+7]=typeof b.at==='number'?b.at:NaN
      data[offset+2]=branchFlag(b.manual) | (b.change==='prompt'?8:b.change==='answer'?16:0) |
        (b.fresh?32:0) | (row.turns?.[0]?64:0) | (typeof b.at==='number' && row.turns?.[b.at]?128:0)
    }else{
      if(typeof row.thread==='string' && row.thread)data[offset+1]=intern(row.thread)
      if(row.thread && row.link)data[offset+5]=intern(row.link.parent)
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
  const {ids,data}=organizationColumns(list)
  const {history_projection,HistoryProjection}=logic()
  const plan=history_projection(list,ids.size,data)
  const out=list.slice()
  if(!plan.length)return out
  // Several revisions can inherit the same topic. Resolve it once per view.
  const topics=new Map<number,string>()
  for(let i=0;i<plan.length;i+=3){
    const at=plan[i],from=plan[i+1],action=plan[i+2],row=list[at],source=list[from]
    if(action===HistoryProjection.Topic){
      let autoTitle=topics.get(from)
      if(autoTitle===undefined){
        autoTitle=automaticTitle(source)??''
        topics.set(from,autoTitle)
      }
      if(autoTitle && row.autoTitle!==autoTitle)out[at]={...row,autoTitle}
    }else if(row!==source){
      const autoTitle=action===HistoryProjection.ShareTitle?source.autoTitle:row.autoTitle
      out[at]={...row,name:source.name,autoTitle,starred:source.starred,folder:source.folder,organizedAt:source.organizedAt}
    }
  }
  return out
}

function treeRows(active:Conversation,list:HistoryEntry[],lineage:false,expanded:boolean):Array<TreeRow & {branch:HistoryEntry['branch']}>
function treeRows(active:Conversation,list:HistoryEntry[],lineage:true,expanded:true):TreeRow[]
function treeRows(active:Conversation,list:HistoryEntry[],lineage:boolean,expanded:boolean){
  const entries=list.slice()
  entries.push(active)
  const {ids,data}=columns(entries,expanded?'edges':'tree',list)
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
