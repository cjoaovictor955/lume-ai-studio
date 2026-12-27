import type {Conversation} from '../chat/chat.ts'
import type {Workspace} from '../history/workspace.ts'
import {resolveModel} from '../../shared/models.ts'
import {logic} from '../platform/logic.ts'
import {base64} from './syncCodec.ts'
export {base64}

export const maxFile = 16 * 1024 * 1024
const utf8 = new TextEncoder()
export async function hash(json:string) {
  return base64(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(json))))
}

// Browser primitives only. Rust drives validation, byte limits, batching and
// conflict resolution. Keep one decoder per stream for split UTF-8 sequences.
const io={
  hash,resolveModel,maxFile,
  uuid:()=>crypto.randomUUID(),
  blob:(json:string)=>new Blob([json]),
  gzip:(input:Blob)=>new Response(input.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
  reader(data:ArrayBuffer) {
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    const decoder=new TextDecoder()
    return {
      read:()=>reader.read(),
      decode:(chunk:Uint8Array)=>decoder.decode(chunk,{stream:true}),
      finish:()=>decoder.decode(),
      cancel:()=>reader.cancel()
    }
  }
}

export function compress(data:Conversation[]|Record<string,string>):Promise<ArrayBuffer> {
  return logic().compress_history(data,io)
}
export function decompress(data:ArrayBuffer):Promise<unknown> {
  return logic().decompress_history(data,io)
}
export function unpack(data:ArrayBuffer):Promise<Conversation[]> {
  return logic().unpack_history(data,io)
}
export function sharedChat(chat:Conversation):Conversation {
  return logic().shared_chat(chat)
}

type Plan={
  chats:Conversation[]
  next:Record<string,string>
  changes:Map<string,Conversation|undefined>
  copies:number
  upload:boolean
}
export function mergeHistory(local:Conversation[],remote:Conversation[],base:Record<string,string>,drafts:Set<string>):Promise<Plan> {
  return logic().merge_history(local,remote,base,drafts,io)
}

export type HistoryJob={suffix:string,file:{id:string,version:string},data:ArrayBuffer}
type Local=Awaited<ReturnType<Workspace['cloudSnapshot']>>
type Prepared={local:Local,plan:Plan,packed:ArrayBuffer|undefined}
export type HistoryResult={
  local:Omit<Local,'chats'> & {chats:{id:string,folder:Conversation['folder']}[]}
  plan:Omit<Plan,'chats'> & {chats:Pick<Conversation,'id'|'updated'>[]}
  packed:ArrayBuffer|undefined
  legacy:Map<string,Conversation>
}

// Planning is read-only. The worker requests a compact delta so unchanged
// bodies and attachments stay in its realm.
export function prepareHistory(db:Workspace,job:HistoryJob):Promise<Prepared> {
  return logic().prepare_history(db,job,io,false)
}
export function historyDelta(db:Workspace,job:HistoryJob):Promise<HistoryResult> {
  return logic().prepare_history(db,job,io,true)
}
