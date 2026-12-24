import type {Conversation} from '../chat/chat.ts'
import type {Workspace} from '../history/workspace.ts'
import {resolveModel} from '../../shared/models.ts'

const utf8 = new TextEncoder()
const limit = 48 * 1024 * 1024
export const maxFile = 16 * 1024 * 1024
export function base64(bytes:Uint8Array) {
  let result = ''
  for(let i=0;i<bytes.length;i+=32768) result+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(result)
}

export async function compress(chats:Conversation[]|Record<string,string>) {
  const input = new Blob([JSON.stringify(chats)])
  if (input.size>limit) throw Error('Histórico acima de 48 MiB. Seus dados locais foram preservados.')
  const content = await new Response(input.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  if (content.byteLength>maxFile-48) throw Error('Histórico compactado acima de 16 MiB.')
  return content
}

export async function decompress(data:ArrayBuffer):Promise<unknown> {
  const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks:Uint8Array<ArrayBuffer>[]=[]
  let size=0
  try {
    while(true) {
      const {done,value}=await reader.read()
      if(done) break
      size+=value.length
      if(size>limit) throw Error('Arquivo de histórico grande demais.')
      chunks.push(value)
    }
  } finally { await reader.cancel() }
  return JSON.parse(await new Blob(chunks).text())
}

export async function unpack(data:ArrayBuffer):Promise<Conversation[]> {
  const list=await decompress(data)
  const valid=(c:Conversation)=>c && /^[a-f0-9-]{36}$/i.test(c.id) && !c.temporary &&
    Number.isSafeInteger(c.updated) && typeof c.settings?.system==='string' &&
    resolveModel(c.settings.model)?.provider===c.settings.provider && Array.isArray(c.turns) && c.turns.length &&
    c.turns.every(t=>t.prompt?.role==='user' && typeof t.prompt.text==='string' &&
      t.answer?.role==='assistant' && typeof t.answer.text==='string')
  if(!Array.isArray(list) || !list.every(valid) || new Set(list.map(c=>c.id)).size!==list.length)
    throw Error('O histórico não é compatível com esta versão.')
  return list
}

async function hash(c:Conversation) {
  return base64(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(JSON.stringify(c)))))
}
export function sharedChat({folder: _folder, ...chat}:Conversation):Conversation {
  return chat
}
async function unchanged(chat:Conversation|undefined, digest:string|undefined, base:string|undefined) {
  // Older clients included the device's folder ID in the saved digest.
  return digest===base || (base!==undefined && chat?.folder!==undefined && await hash(chat)===base)
}
export async function mergeHistory(local:Conversation[], remote:Conversation[], base:Record<string,string>, drafts:Set<string>) {
  const here=new Map(local.map(c=>[c.id,c]))
  const there=new Map(remote.map(c=>[c.id,c]))
  const changes=new Map<string,Conversation|undefined>()
  const next:Record<string,string>={}
  let copies=0, upload=false
  for (const id of new Set([...here.keys(),...there.keys()])) {
    const a=here.get(id), b=there.get(id)
    const left=a && await hash(sharedChat(a)), right=b && await hash(sharedChat(b))
    if (left!==undefined && left===right) {
      next[id]=left
      continue
    }
    if (await unchanged(b,right,base[id])) { upload=true; continue }
    const localUnchanged=await unchanged(a,left,base[id])
    if (!b && (drafts.has(id) || !localUnchanged)) { upload=true; continue }
    if (localUnchanged || !a) {
      const incoming=b && sharedChat(b)
      if (incoming && a?.folder!==undefined) incoming.folder=a.folder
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
  for(const chat of chats) next[chat.id]??=await hash(chat)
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
  const plan=await mergeHistory(local.chats,chats,replaced?{}:local.base,new Set(local.recent.filter(r=>r.draft).map(r=>r.id)))
  const packed=plan.upload ? await compress(plan.chats) : undefined
  return {local,plan,packed}
}
export type HistoryResult=Awaited<ReturnType<typeof prepareHistory>>
