import type {Conversation} from '../chat/chat.ts'
import type {Workspace} from '../history/workspace.ts'
import {resolveModel} from '../../shared/models.ts'
import {base64} from './syncCodec.ts'
export {base64}

const utf8 = new TextEncoder()
const limit = 48 * 1024 * 1024
export const maxFile = 16 * 1024 * 1024

export async function compress(chats:Conversation[]|Record<string,string>) {
  const input = new Blob([JSON.stringify(chats)])
  if (input.size>limit) throw Error('Histórico acima de 48 MiB. Seus dados locais foram preservados.')
  const content = await new Response(input.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  if (content.byteLength>maxFile-48) throw Error('Histórico compactado acima de 16 MiB.')
  return content
}

export async function decompress(data:ArrayBuffer):Promise<unknown> {
  const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder=new TextDecoder()
  let size=0, json=''
  try {
    while(true) {
      const {done,value}=await reader.read()
      if(done) break
      size+=value.length
      if(size>limit) throw Error('Arquivo de histórico grande demais.')
      // A UTF-8 sequence may span two inflated chunks.
      json+=decoder.decode(value,{stream:true})
    }
  } finally { await reader.cancel() }
  return JSON.parse(json+decoder.decode())
}

export async function unpack(data:ArrayBuffer):Promise<Conversation[]> {
  const list=await decompress(data)
  const valid=(c:Conversation)=>c && typeof c.id==='string' && /^[a-f0-9-]{36}$/i.test(c.id) && !c.temporary &&
    Number.isSafeInteger(c.updated) && typeof c.settings?.system==='string' &&
    typeof c.settings.provider==='string' && resolveModel(c.settings.model)?.provider===c.settings.provider &&
    Array.isArray(c.turns) && c.turns.length &&
    c.turns.every(t=>t?.prompt?.role==='user' && typeof t.prompt.text==='string' &&
      t.answer?.role==='assistant' && typeof t.answer.text==='string')
  if(!Array.isArray(list) || !list.every(valid) || new Set(list.map(c=>c.id)).size!==list.length)
    throw Error('O histórico não é compatível com esta versão.')
  return list
}

async function hash(json:string) {
  return base64(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(json))))
}
export function sharedChat({folder: _folder, ...chat}:Conversation):Conversation {
  return chat
}
type Pair={id:string,local?:string,remote?:string,same:boolean}
function serialize(id:string,a?:Conversation,b?:Conversation):Pair {
  const local=a && JSON.stringify(sharedChat(a))
  const remote=b && JSON.stringify(sharedChat(b))
  // Share only identical serialized bytes, never just matching timestamps.
  if(local===remote)return {id,local,same:true}
  return {id,local,remote,same:false}
}
async function compare({id,local,remote,same}:Pair) {
  const left=local===undefined ? undefined : await hash(local)
  const right=same ? left : remote===undefined ? undefined : await hash(remote)
  return {id,left,right}
}
async function* comparisons(here:Map<string,Conversation>,there:Map<string,Conversation>) {
  const rows:Pair[]=[]
  let units=0
  for(const id of new Set([...here.keys(),...there.keys()])) {
    const row=serialize(id,here.get(id),there.get(id))
    rows.push(row)
    units+=(row.local?.length ?? 0)+(row.remote?.length ?? 0)
    // Limit concurrent WebCrypto copies and retain merge order across batches.
    if(rows.length>=16 || units>=128*1024) {
      yield* await Promise.all(rows.map(compare))
      rows.length=0
      units=0
    }
  }
  if(rows.length)yield* await Promise.all(rows.map(compare))
}
async function unchanged(chat:Conversation|undefined, digest:string|undefined, base:string|undefined) {
  // Older clients included the device's folder ID in the saved digest.
  return digest===base || (base!==undefined && chat?.folder!==undefined && await hash(JSON.stringify(chat))===base)
}
export async function mergeHistory(local:Conversation[], remote:Conversation[], base:Record<string,string>, drafts:Set<string>) {
  const here=new Map(local.map(c=>[c.id,c]))
  const there=new Map(remote.map(c=>[c.id,c]))
  const changes=new Map<string,Conversation|undefined>()
  const next:Record<string,string>={}
  const retained=new Map<string,string>()
  let copies=0, upload=false
  for await(const {id,left,right} of comparisons(here,there)) {
    const a=here.get(id), b=there.get(id)
    if (left!==undefined && left===right) {
      next[id]=left
      continue
    }
    if(left!==undefined)retained.set(id,left)
    if (await unchanged(b,right,base[id])) { upload=true; continue }
    const localUnchanged=await unchanged(a,left,base[id])
    if (!b && (drafts.has(id) || !localUnchanged)) { upload=true; continue }
    if (localUnchanged || !a) {
      const incoming=b && sharedChat(b)
      if (incoming && a?.folder!==undefined) incoming.folder=a.folder
      if (right!==undefined) retained.set(id,right)
      if (incoming) here.set(id,incoming)
      else here.delete(id)
      changes.set(id,incoming)
    } else if (b) {
      const copy={...sharedChat(b),id:crypto.randomUUID(),name:'Outra versão · '+(b.name || b.turns[0].prompt.text.slice(0,55))}
      here.set(copy.id,copy)
      changes.set(copy.id,copy)
      copies++
      upload=true
    }
  }
  const chats=[...here.values()].map(sharedChat)
  // Keep the legacy key order. Only conflict copies have new bytes to hash.
  for(const chat of chats) next[chat.id]??=retained.get(chat.id) ?? await hash(JSON.stringify(chat))
  return {chats,next,changes,copies,upload}
}

export type HistoryJob={suffix:string,file:{id:string,version:string},data:ArrayBuffer}

// Read-only planning. The caller retains all credentials, writes and version guards.
export async function prepareHistory(db:Workspace,{file,data}:HistoryJob) {
  const chats=await unpack(data)
  const local=await db.cloudSnapshot()
  // Absence only means deletion relative to the same Drive file. Older clients
  // stored no ID. An empty first revision is a newly initialized history.
  const replaced=local.file!==undefined ? local.file!==file.id :
    file.version==='1' && chats.length===0
  // An explicit delete removes both stores in the same transaction. A surviving
  // sidebar row with a synced revision but no body is an inconsistent snapshot,
  // not permission to propagate the absence to another device.
  const base=replaced?{}:local.base
  const present=new Set(local.chats.map(c=>c.id))
  const drafts=new Set<string>()
  for(const row of local.recent){
    if(base[row.id] && !present.has(row.id))throw Error('Histórico local incompleto. A cópia do Drive foi preservada.')
    if(row.draft || row.pending)drafts.add(row.id)
  }
  const plan=await mergeHistory(local.chats,chats,base,drafts)
  const packed=plan.upload ? await compress(plan.chats) : undefined
  return {local,plan,packed}
}
// Keep unchanged turns and attachment bodies inside the worker. In particular,
// an idle poll must not clone the full history back onto the UI thread.
export async function historyDelta(db:Workspace,job:HistoryJob){
  const {local,plan,packed}=await prepareHistory(db,job)
  // Old databases may still have a body without a sidebar revision. Such
  // entries cannot be re-read by revision, so keep their approved snapshot.
  const versioned=new Set(local.recent.filter(row=>row.version).map(row=>row.id))
  const legacy=new Map<string,Conversation>()
  for(const chat of local.chats){
    if(!versioned.has(chat.id) && !plan.changes.has(chat.id))legacy.set(chat.id,chat)
  }
  return {
    local:{...local,chats:local.chats.map(({id,folder})=>({id,folder}))},
    plan:{...plan,chats:plan.chats.map(({id,updated})=>({id,updated}))},
    packed,legacy
  }
}
export type HistoryResult=Awaited<ReturnType<typeof historyDelta>>
