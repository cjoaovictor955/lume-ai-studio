import {foldLatin} from '../platform/native.ts'
import {logic} from '../platform/logic.ts'
import type { Message } from '../../shared/types.ts'
import { conversation, generations, newAnswer, title, type Generation, type Conversation, type HistoryEntry, type Turn } from '../chat/chat.ts'

export {fold} from './fold.ts'
export type Side = 'prompt' | 'answer'
export type Location = { index: number, side: Side, version?:boolean }
export type Folder = { id: string, parent?: string, name: string, project?: {vcs:string,notes:string} }
export type Match = Location & { chat: HistoryEntry, snippet: string }
type TreeRow = {chat:HistoryEntry,level:number,rails:boolean[]}
type RecordRow = Pick<HistoryEntry,'id'|'updated'|'branch'|'organizedAt'|'turns'> | {
  organizedAt?:number, draft?:boolean, link?:unknown,
  id:string, updated:number, branch:boolean, automatic?:boolean, thread?:string|null
}

// Shared chat factories and text normalization retain their original contracts.
const host={conversation,generations,newAnswer,title,foldLatin}

export function automaticVersion(chat:Pick<Conversation,'branch'>) {
  return logic().automatic_version(chat)
}

export function versionGroups<T extends RecordRow>(list:readonly T[],active?:string){
  const groups=logic().version_groups(list,active)
  const visible:T[]=groups.visible()
  return {
    visible,
    head:(id:string):T|undefined=>groups.head(id),
    base:(id:string):T|undefined=>groups.base(id),
    metadata:(id:string):T|undefined=>groups.metadata(id),
    multiple:(id:string)=>groups.multiple(id),
    hasDraft:(id:string)=>groups.has_draft(id),
  }
}

export function organizedHistory(list:HistoryEntry[]):HistoryEntry[]{
  return logic().organized_history(list)
}

export function branchTree(active:Conversation,list:HistoryEntry[],includeVersions=false):Array<TreeRow & {branch:HistoryEntry['branch']}>{
  return logic().branch_tree(active,list,includeVersions)
}

export function lineage(active:Conversation,list:HistoryEntry[]):TreeRow[]{
  return logic().lineage(active,list)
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

export function searchDocuments(list:HistoryEntry[]):IndexedDocument[] {
  return logic().search_documents(list,title)
}

export function rankedHits(docs:IndexedDocument[],ids:Uint32Array,scope:Set<string>,term:string,
  favorites:boolean,limit:number):Match[] {
  return logic().ranked_hits(foldLatin,docs,ids,scope,term,favorites,limit)
}

export function searchMessages(list:HistoryEntry[],query:string,favorites:boolean,limit:number):Match[] {
  return logic().search_messages(host,list,query,favorites,limit)
}
