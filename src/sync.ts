import type { Conversation } from './chat.ts'
import { openWorkspace, type Workspace } from './workspace.ts'
import { resolveModel } from '../shared/models.ts'

import { renew, type Session } from './oauth.ts'

export type Account = Session & { pass:string, id:string, email?:string }
const utf8 = new TextEncoder()
const limit = 48 * 1024 * 1024
const maxFile = 16 * 1024 * 1024
function base64(bytes:Uint8Array) {
  let result = ''
  for(let i=0;i<bytes.length;i+=32768) result+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(result)
}
async function derive(account:Account, salt:Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw',utf8.encode(account.pass),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},key,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
async function encrypt(account:Account, chats:Conversation[]) {
  const input = new Blob([JSON.stringify(chats)])
  if (input.size>limit) throw Error('Histórico acima de 48 MiB. Seus dados locais foram preservados.')
  const content = await new Response(input.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  if (content.byteLength>maxFile-48) throw Error('Histórico compactado acima de 16 MiB.')
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await derive(account,salt)
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode('lume-v1:'+account.id)},key,content)
  return new Blob([salt,iv,data],{type:'application/octet-stream'})
}
async function decrypt(account:Account, bytes:Uint8Array<ArrayBuffer>): Promise<Conversation[]> {
  if(bytes.length>maxFile || bytes.length<44) throw Error('Arquivo de histórico inválido.')
  const key=await derive(account,bytes.slice(0,16))
  let data:ArrayBuffer
  try {
    data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(16,28),
      additionalData:utf8.encode('lume-v1:'+account.id)},key,bytes.slice(28))
  } catch { throw Error('Senha de sincronização incorreta ou histórico danificado.') }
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
  const list: unknown=JSON.parse(await new Blob(chunks).text())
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
export async function mergeHistory(local:Conversation[], remote:Conversation[], base:Record<string,string>, drafts:Set<string>) {
  const here=new Map(local.map(c=>[c.id,c]))
  const there=new Map(remote.map(c=>[c.id,c]))
  const changes=new Map<string,Conversation|undefined>()
  let copies=0, upload=false
  for (const id of new Set([...here.keys(),...there.keys()])) {
    const a=here.get(id), b=there.get(id)
    const left=a && await hash(a), right=b && await hash(b)
    if (left===right) continue
    if (right===base[id] || (!b && (drafts.has(id) || left!==base[id]))) { upload=true; continue }
    if (left===base[id] || !a) {
      if (b) here.set(id,b)
      else here.delete(id)
      changes.set(id,b)
    } else if (b) {
      const copy={...b,id:crypto.randomUUID(),name:'Outra versão · '+(b.name || b.turns[0].prompt.text.slice(0,55))}
      here.set(copy.id,copy)
      changes.set(copy.id,copy)
      copies++
      upload=true
    }
  }
  const chats=[...here.values()]
  const next:Record<string,string>={}
  for(const chat of chats) next[chat.id]=await hash(chat)
  return {chats,next,changes,copies,upload}
}

const api='https://www.googleapis.com'
const root='/drive/v3'
const name='lume-v1.enc'
const conflict='Houve outra alteração. Sincronize novamente.'
type Version={id:string,version:string,etag?:string}
async function request(account:Account, route:string, init:RequestInit={}) {
  let res:Response
  try {
    res=await fetch(api+route,{
      ...init, credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(45000),
      referrerPolicy:'no-referrer',headers:{...init.headers,Authorization:'Bearer '+account.token}
    })
  } catch { throw Error('Drive indisponível. O histórico local continua disponível.') }
  if(res.status===401) account.expires=0
  if(!res.ok) throw Error([409,412].includes(res.status)?conflict:
    res.status===401 || res.status===403?'Confira a permissão do Google Drive e reconecte sua conta.':
    'Não foi possível sincronizar com o Drive. Tente novamente mais tarde.')
  return res
}
async function find(account:Account):Promise<Version|undefined> {
  const query=new URLSearchParams({spaces:'appDataFolder',q:"name='"+name+"' and trashed=false",
    fields:'files(id,size,version),nextPageToken'})
  const data=await (await request(account,root+'/files?'+query)).json()
  if(!Array.isArray(data.files) || data.files.length>1 || data.nextPageToken)
    throw Error('Resultado ambíguo no Drive. Nenhum arquivo foi substituído.')
  const file=data.files[0]
  if(!file) return
  if(!/^[a-zA-Z0-9_-]+$/.test(file.id) || typeof file.id!=='string' ||
    !/^\d+$/.test(file.version) || !(Number(file.size)<=maxFile))
    throw Error('Arquivo de histórico inválido ou maior que 16 MiB.')
  return {id:file.id,version:file.version}
}
async function read(account:Account) {
  if(account.pass.length<12) throw Error('Use pelo menos 12 caracteres na senha.')
  await renew(account)
  const {user}=await (await request(account,root+'/about?fields=user(permissionId,emailAddress)')).json()
  if(typeof user?.permissionId!=='string' || !/^[\w-]+$/.test(user.permissionId) ||
    (account.id && account.id!==user.permissionId)) throw Error('Conta Google diferente. Reconecte a conta original.')
  account.id=user.permissionId
  account.email=user.emailAddress
  const file=await find(account)
  if(!file) return {chats:[] as Conversation[],file}
  const response=await request(account,root+'/files/'+file.id+'?alt=media')
  file.etag=response.headers.get('ETag') || undefined
  return {chats:await decrypt(account,new Uint8Array(await response.arrayBuffer())),file}
}
async function write(account:Account,chats:Conversation[],file?:Version) {
  const content=await encrypt(account,chats)
  const current=await find(account)
  if(current?.id!==file?.id || current?.version!==file?.version) throw Error(conflict)
  const upload='/upload'+root+'/files'
  if(file) {
    await request(account,upload+'/'+file.id+'?uploadType=media',{
      method:'PATCH',body:content,headers:file.etag?{'If-Match':file.etag}:{}
    })
  } else {
    const boundary=crypto.randomUUID()
    const metadata=JSON.stringify({name,parents:['appDataFolder']})
    const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+metadata,
      '\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n',content,'\r\n--'+boundary+'--\r\n'],
      {type:'multipart/related; boundary='+boundary})
    await request(account,upload+'?uploadType=multipart',{method:'POST',body})
  }
}
export async function copyLocalHistory(account:Account, local: Workspace) {
  if (!account.id || local.suffix) throw Error('Perfil local inválido.')
  const target=await openWorkspace(()=>{},'.'+account.id)
  const source=await local.cloudSnapshot()
  const before=await target.cloudSnapshot()
  const existing=new Set(before.recent.map(r=>r.id))
  const imports=new Map(source.chats.filter(c=>!existing.has(c.id) && !before.base[c.id]).map(c=>[c.id,c]))
  await target.applyCloud(before,imports,before.base)
}

export async function connect(account:Account) {
  const state=await read(account)
  if(!state.file) await write(account,[])
  return account
}
export async function sync(db:Workspace,account:Account) {
  if(!account.id || db.suffix!=='.'+account.id) throw Error('Conta diferente da conversa atual.')
  const remote=await read(account)
  if(!remote.file) throw Error('Histórico remoto removido. Reconecte a conta para inicializar.')
  const local=await db.cloudSnapshot()
  const plan=await mergeHistory(local.chats,remote.chats,local.base,new Set(local.recent.filter(r=>r.draft).map(r=>r.id)))
  if(plan.upload) await write(account,plan.chats,remote.file)
  await db.applyCloud(local,plan.changes,plan.next)
  return {changes:plan.changes,copies:plan.copies}
}
