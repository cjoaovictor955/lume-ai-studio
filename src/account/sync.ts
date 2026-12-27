import {documentFile,documentMark,type Doc} from '../vcs/extensions.ts'
import {profilePlan,validateProfile,importPreferences} from './profile.ts'
import { exportParts, type Conversation } from '../chat/chat.ts'
import {locale} from '../ui/i18n.ts'
import {resolveModel} from '../../shared/models.ts'
import { openWorkspace, type Workspace } from '../history/workspace.ts'
import {base64,compress,decompress,maxFile,historyDelta,sharedChat,unpack,type HistoryJob,type HistoryResult} from './syncHistory.ts'
export {mergeHistory} from './syncHistory.ts'

import { renew, type Session } from './oauth.ts'

export type Account = Session & { pass:string, id:string, email?:string, exports?:boolean, jsonCopies?:boolean, folder?:string }
const utf8 = new TextEncoder()
async function derive(account:Account, salt:Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw',utf8.encode(account.pass),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},key,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
const simpleHeader=utf8.encode('LUME-GZIP-1\n')
async function pack(account:Account, content:ArrayBuffer,domain='lume-v1') {
  if(!account.pass) return new Blob([simpleHeader,content],{type:'application/octet-stream'})
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await derive(account,salt)
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(domain+':'+account.id)},key,content)
  return new Blob([salt,iv,data],{type:'application/octet-stream'})
}
async function decrypt(account:Account, bytes:Uint8Array<ArrayBuffer>,domain='lume-v1') {
  if(bytes.length>maxFile || bytes.length<22) throw Error('Arquivo de histórico inválido.')
  let data:ArrayBuffer
  if(simpleHeader.every((byte,i)=>byte===bytes[i])) {
    if(account.pass) throw Error('Este histórico usa apenas o login do Google. Desative a senha extra para entrar.')
    data=bytes.slice(simpleHeader.length).buffer
  } else {
    if(!account.pass) throw Error('Este histórico tem senha extra. Informe a senha em Mais opções.')
    const key=await derive(account,bytes.slice(0,16))
    try {
      data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(16,28),
        additionalData:utf8.encode(domain+':'+account.id)},key,bytes.slice(28))
    } catch { throw Error('Senha de sincronização incorreta ou histórico danificado.') }
  }
  return data
}
async function decode(account:Account,bytes:Uint8Array<ArrayBuffer>,domain:string) {
  return decompress(await decrypt(account,bytes,domain))
}

// The worker has no network role. Its only input is the compressed payload
// and identifiers for the same local snapshot. Never retry a validation error.
async function historyPlan(db:Workspace,job:HistoryJob) {
  if(typeof Worker==='undefined')return historyDelta(db,job)
  let worker:Worker
  try { worker=new Worker(new URL('./history.worker.ts',import.meta.url),{type:'module'}) }
  catch { return historyDelta(db,job) }
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    const result=await new Promise<HistoryResult|undefined>((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('A leitura do histórico demorou demais. Tente novamente.')),90000)
      worker.onerror=worker.onmessageerror=()=>resolve(undefined)
      worker.onmessage=({data}:MessageEvent<{result?:HistoryResult,error?:string}>)=>{
        if(data.error)reject(Error(data.error))
        else resolve(data.result)
      }
      worker.postMessage(job)
    })
    if(result)return result
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
  // Some embedded browsers block workers. The fallback checks the same snapshot.
  return historyDelta(db,job)
}

const api='https://www.googleapis.com'
const root='/drive/v3'
const profileFile='lume-profile-1.enc'
const conflict='Houve outra alteração. Sincronize novamente.'
type Version={id:string,version:string,etag?:string}
const lastRead=new WeakMap<Account,{id:string,history:Version,profile?:Version}>()

// On mobile a page can freeze before the normal save timer runs. Flush a
// pending local change when hidden and check Drive again on every return.
export function watchDrive(refresh:(probe:boolean)=>void) {
  let pending:ReturnType<typeof setTimeout>|undefined
  let urgent=false
  let lastCheck=-Infinity
  function flush() {
    clearTimeout(pending)
    pending=undefined
    urgent=false
    lastCheck=Date.now()
    refresh(false)
  }
  function schedule(delay=650) {
    if(urgent)return
    urgent=delay===0
    clearTimeout(pending)
    if(document.hidden) flush()
    else pending=setTimeout(flush,delay)
  }
  function hide() {
    if(pending!==undefined)flush()
    lastCheck=-Infinity
  }
  function check() {
    if(document.hidden || pending!==undefined)return
    const now=Date.now()
    if(now>=lastCheck && now-lastCheck<1000)return
    lastCheck=now
    refresh(true)
  }
  function visibility(){if(document.hidden)hide();else check()}
  const timer=setInterval(check,15000)
  window.addEventListener('online',flush)
  window.addEventListener('focus',check)
  window.addEventListener('pageshow',check)
  window.addEventListener('pagehide',hide)
  document.addEventListener('visibilitychange',visibility)
  schedule(150)
  return {schedule,completed:()=>schedule(0),dispose(){
    clearTimeout(pending)
    clearInterval(timer)
    window.removeEventListener('online',flush)
    window.removeEventListener('focus',check)
    window.removeEventListener('pageshow',check)
    window.removeEventListener('pagehide',hide)
    document.removeEventListener('visibilitychange',visibility)
  }}
}

// This is only a foreground polling shortcut. Local saves always use sync().
export async function remoteChanged(account:Account) {
  const last=lastRead.get(account)
  if(!last || last.id!==account.id || account.expires<=Date.now()) return true
  try {
    const history=await find(account)
    if(history?.id!==last.history.id || history.version!==last.history.version) return true
    const profile=await find(account,profileFile)
    return profile?.id!==last.profile?.id || profile?.version!==last.profile?.version
  } catch(error) {
    if(account.expires===0) return true // Revalidate with the normal sign-in flow.
    throw error
  }
}
async function request(account:Account, route:string, init:RequestInit={}) {
  let res:Response
  const token=account.token
  try {
    res=await fetch(api+route,{
      ...init, credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(45000),
      referrerPolicy:'no-referrer',headers:{...init.headers,Authorization:'Bearer '+token}
    })
  } catch { throw Error('Drive indisponível. O histórico local continua disponível.') }
  if(res.status===401 && account.token===token) account.expires=0
  if(!res.ok) throw Error([409,412].includes(res.status)?conflict:
    res.status===401 || res.status===403?'Confira a permissão do Google Drive e reconecte sua conta.':
    'Não foi possível sincronizar com o Drive. Tente novamente mais tarde.')
  return res
}
async function find(account:Account,name='lume-v1.enc'):Promise<Version|undefined> {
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
export async function verifyDriveIdentity(account:Account) {
  if(account.pass && account.pass.length<12) throw Error('Use pelo menos 12 caracteres na senha.')
  const canRefresh=account.id && !account.web && account.expires>Date.now()
  await renew(account)
  const identity=()=>request(account,root+'/about?fields=user(permissionId,emailAddress)')
  // A native token may expire early. Retry only the identity read, never a write.
  const response=await identity().catch(async error=>{
    if(!canRefresh || account.expires!==0) throw error
    await renew(account)
    return identity()
  })
  const {user}=await response.json()
  if(typeof user?.permissionId!=='string' || !/^[\w-]+$/.test(user.permissionId) ||
    (account.id && account.id!==user.permissionId)) throw Error('Conta Google diferente. Reconecte a conta original.')
  account.id=user.permissionId
  account.email=user.emailAddress
}

async function read(account:Account) {
  await verifyDriveIdentity(account)
  const file=await find(account)
  if(!file) return
  const media=await request(account,root+'/files/'+file.id+'?alt=media')
  file.etag=media.headers.get('ETag') || undefined
  return {data:await decrypt(account,new Uint8Array(await media.arrayBuffer())),file}
}
async function write(account:Account,chats:Conversation[]|Record<string,string>|ArrayBuffer,file?:Version,name='lume-v1.enc') {
  const content=await pack(account,chats instanceof ArrayBuffer?chats:await compress(chats),name===profileFile?'lume-profile-1':name==='lume-v1.enc'?'lume-v1':name)
  const current=await find(account,name)
  if(current?.id!==file?.id || current?.version!==file?.version) throw Error(conflict)
  const upload='/upload'+root+'/files'
  if(file) {
    await request(account,upload+'/'+file.id+'?uploadType=media',{
      method:'PATCH',body:content,headers:file.etag?{'If-Match':file.etag}:{}
    })
  } else {
    const body=multipart({name,parents:['appDataFolder']},content)
    await request(account,upload+'?uploadType=multipart',{method:'POST',body})
  }
}

function multipart(metadata:object,content:Blob) {
  const boundary=crypto.randomUUID()
  return new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata),
    '\r\n--'+boundary+'\r\nContent-Type: '+content.type+'\r\n\r\n',content,'\r\n--'+boundary+'--\r\n'],
    {type:'multipart/related; boundary='+boundary})
}

type Item={id:string,shared?:boolean,sha256Checksum?:string,appProperties?:{chat?:string,hash?:string}}
function checkedId(item:Item) {
  if(!/^[\w-]+$/.test(item?.id ?? '') || item.shared) throw Error('Confira a privacidade da pasta Lume no Drive.')
  return item.id
}
async function listFiles(account:Account,filter:string) {
  const files:Item[]=[]
  let pageToken=''
  do {
    const query=new URLSearchParams({spaces:'drive',q:'trashed=false and '+filter,pageSize:'1000',
      fields:'nextPageToken,files(id,shared,sha256Checksum,appProperties)'})
    if(pageToken) query.set('pageToken',pageToken)
    const page=await (await request(account,root+'/files?'+query)).json()
    files.push(...page.files)
    pageToken=page.nextPageToken
  } while(pageToken)
  return files
}
type ExportStamp={source:string,hash:string,language?:string,labels?:Map<string,string>}
type ExportCache={id:string,folder:string,json?:Map<string,ExportStamp>,md?:Map<string,ExportStamp>}
const exportsByAccount=new WeakMap<Account,ExportCache>()
const maxExportStamps=2048

// Markdown headings can change without changing the conversation itself.
function markdownLabels(chat:Conversation) {
  const labels=new Map<string,string>()
  for(const {answer:{model}} of chat.turns){
    if(labels.has(model))continue
    if(typeof model!=='string' || model.length>256 || labels.size>=8)return
    const label=resolveModel(model)?.label ?? model
    if(label.length>256)return
    labels.set(model,label)
  }
  return labels
}
function exportMatches(stamp:ExportStamp,source:string,previous?:Item) {
  if(stamp.source!==source || stamp.hash!==previous?.sha256Checksum)return false
  if(stamp.labels){
    if(stamp.language!==locale())return false
    for(const [model,label] of stamp.labels)if((resolveModel(model)?.label ?? model)!==label)return false
  }
  return true
}
type ExportRow=Pick<Conversation,'id'|'updated'>
type ReadChat=(id:string)=>Promise<Conversation>
async function exportChats(account:Account,chats:ExportRow[],digests:Record<string,string>,readChat:ReadChat) {
  const mimeType='application/vnd.google-apps.folder'
  const folders=await listFiles(account,"mimeType='"+mimeType+"' and appProperties has { key='lume' and value='exports-v1' }")
  if(folders.length>1) throw Error('Há mais de uma pasta Lume. Verifique as cópias no Drive.')
  const folder=folders[0] ?? await (await request(account,root+'/files?fields=id,shared',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Lume',mimeType,appProperties:{lume:'exports-v1'}})
  })).json()
  account.folder=checkedId(folder)
  let cache=exportsByAccount.get(account)
  if(!cache || cache.id!==account.id || cache.folder!==account.folder){
    cache={id:account.id,folder:account.folder}
    exportsByAccount.set(account,cache)
  }
  // A first export can span many files. Prioritize the latest conversation
  // and keep Markdown working even when a JSON upload fails.
  const recent=[...chats].sort((a,b)=>b.updated-a.updated)
  let failed=false
  for(const format of ['json','md'] as const){
    if(format==='json'?account.jsonCopies!==true:!account.exports)continue
    try { cache[format]=await exportFormat(account,recent,account.folder,format,digests,readChat,cache[format]) }
    catch { failed=true }
  }
  if(failed)throw Error('Exportação pendente.')
}

async function exportFormat(account:Account,chats:ExportRow[],folder:string,format:'md'|'json',
  digests:Record<string,string>,readChat:ReadChat,cached?:Map<string,ExportStamp>){
  const type=format==='json'?'application/json':'text/markdown'
  const files=await listFiles(account,"'"+folder+"' in parents and mimeType='"+type+"'")
  const known=new Map(files.filter(f=>f.appProperties?.chat && !f.shared && f.sha256Checksum &&
    f.sha256Checksum===f.appProperties.hash).map(f=>[f.appProperties!.chat!,f]))
  // Retain only metadata for recent chats. Publish after a successful pass.
  const next=new Map<string,ExportStamp>()
  for(const {id} of chats) {
    const previous=known.get(id)
    if(previous)checkedId(previous)
    const source=digests[id]
    const stamp=cached?.get(id)
    const remember=!!source && next.size<maxExportStamps
    if(stamp && exportMatches(stamp,source,previous)){
      if(remember)next.set(id,stamp)
      continue
    }
    const chat=await readChat(id)
    const labels=remember && format==='md' ? markdownLabels(chat) : undefined
    const language=labels && locale()
    // Explicit allowlist. Visible files are never trusted as sync input.
    const body=new Blob(format==='md'?exportParts(chat,undefined,true):[JSON.stringify({
      version:1,id:chat.id,title:chat.name || chat.autoTitle || '',
      messages:chat.turns.flatMap(({prompt,answer})=>[
        {role:'user',content:prompt.text},{role:'assistant',content:answer.text}
      ])
    },null,2)],{type})
    const digest=await crypto.subtle.digest('SHA-256',await body.arrayBuffer())
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
    if(remember && (format==='json' || labels))next.set(chat.id,{source,hash,labels,language})
    if(previous?.sha256Checksum===hash) continue
    const label=(chat.name || chat.turns[0].prompt.text).replace(/[\\/:*?"<>|\s]+/g,' ').trim().slice(0,64)
    const metadata={name:(label || 'Conversa')+' · '+chat.id.slice(0,8)+'.'+format,
      appProperties:{chat:chat.id,hash},...(previous?{}:{parents:[folder]})}
    const path=previous?'/'+previous.id:''
    await request(account,'/upload'+root+'/files'+path+'?uploadType=multipart',{
      method:previous?'PATCH':'POST',body:multipart(metadata,body)
    })
  }
  return next
}

// Immutable document IDs. Publish part zero last, so an interrupted upload
// cannot announce a complete document to a second device.
const partSize=6*1024*1024
function docName(id:string,index:number) {
  if(!/^[a-f0-9-]{36}$/i.test(id)) throw Error('Identificador de documento inválido.')
  return 'lume-doc-1-'+id+'-'+index+'.enc'
}
type Part={data:string,size:string,mime:string,digest:string}
async function checksum(bytes:Uint8Array<ArrayBuffer>) {
  return base64(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
}
async function getPart(account:Account,name:string,version:Version) {
  const res=await request(account,root+'/files/'+version.id+'?alt=media')
  const part=await decode(account,new Uint8Array(await res.arrayBuffer()),name) as Part
  if(typeof part?.data!=='string'||typeof part.mime!=='string'||!Number.isSafeInteger(Number(part.size))||Number(part.size)<=0)
    throw Error('Parte de documento inválida.')
  if(part.data.length>partSize*4/3)throw Error('Parte de documento extensa demais.')
  const raw=atob(part.data)
  const bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  if(!bytes.length || bytes.length>partSize || await checksum(bytes)!==part.digest)
    throw Error('Falha na verificação do documento.')
  return {bytes,size:Number(part.size),mime:part.mime}
}
type StoragePair=Pick<Storage,'getItem'|'setItem'>
export async function syncDocuments(account:Account,store:StoragePair,rows:Record<string,string>) {
  const docs=new Map<string,Doc>()
  for(const [key,value] of Object.entries(rows)) if(key.startsWith('vcs.1/')) {
    for(const d of JSON.parse(value).docs as Doc[]) docs.set(d.id,d)
  }
  const suffix='.'+account.id
  let missing=0
  for(const doc of docs.values()) {
    const mark=documentMark(suffix,doc.id)
    const local=await documentFile(suffix,doc.id)
    if(local && local.size>0 && store.getItem(mark)===String(local.size)) continue
    const first=docName(doc.id,0)
    const head=await find(account,first)
    if(!head) {
      if(!local?.size) {missing++;continue}
      for(let index=Math.ceil(local.size/partSize)-1;index>=0;index--) {
        const name=docName(doc.id,index)
        const bytes=new Uint8Array(await local.slice(index*partSize,(index+1)*partSize).arrayBuffer())
        const previous=index ? await find(account,name):undefined
        if(previous) {
          const part=await getPart(account,name,previous)
          if(part.size!==local.size || await checksum(part.bytes)!==await checksum(bytes)) throw Error(conflict)
          continue
        }
        await write(account,{size:String(local.size),mime:local.type,data:base64(bytes),digest:await checksum(bytes)},undefined,name)
      }
      store.setItem(mark,String(local.size))
    } else {
      const start=await getPart(account,first,head)
      if(local && local.size!==start.size) throw Error('Há duas versões do documento. Adicione uma cópia com outro nome.')
      const parts:Blob[]=[]
      const count=Math.ceil(start.size/partSize)
      for(let i=0;i<count;i++) {
        const name=docName(doc.id,i)
        const version=i?await find(account,name):head
        if(!version) throw Error('Documento incompleto no Drive. Sincronize o aparelho de origem.')
        const part=i?await getPart(account,name,version):start
        if(part.size!==start.size || part.mime!==start.mime || part.bytes.length!==Math.min(partSize,start.size-i*partSize))
          throw Error('Parte de documento incompatível.')
        if(local) {
          const bytes=new Uint8Array(await local.slice(i*partSize,(i+1)*partSize).arrayBuffer())
          if(await checksum(bytes)!==await checksum(part.bytes)) throw Error(conflict)
        } else parts.push(new Blob([part.bytes]))
      }
      if(!local) await documentFile(suffix,doc.id,new File(parts,doc.name,{type:start.mime}))
      store.setItem(mark,String(start.size))
    }
  }
  return missing
}

export async function copyLocalHistory(account:Account, local: Workspace, connected?:Workspace) {
  if (!account.id || local.suffix || (connected && connected.suffix!=='.'+account.id)) throw Error('Perfil local inválido.')
  const target=connected ?? await openWorkspace(()=>{},'.'+account.id)
  const source=await local.cloudSnapshot()
  const before=await target.cloudSnapshot()
  const existing=new Set(before.recent.map(r=>r.id))
  const imports=new Map(source.chats.filter(c=>!existing.has(c.id) && !before.base[c.id]).map(c=>[c.id,typeof localStorage==='undefined'?sharedChat(c):c]))
  if(typeof localStorage!=='undefined') await importPreferences(localStorage,target.suffix)
  await target.applyCloud(before,imports,before.base)
}

export async function connect(account:Account) {
  const state=await read(account)
  if(!state) await write(account,[])
  else await unpack(state.data)
  return account
}
type Updates=Map<string,Conversation|undefined>
export async function sync(db:Workspace,account:Account,store?:StoragePair,
  receive?:(changes:Updates,count:number,historyCode:string)=>Promise<void>) {
  if(!account.id || db.suffix!=='.'+account.id) throw Error('Conta diferente da conversa atual.')
  lastRead.delete(account)
  const remote=await read(account)
  if(!remote) throw Error('Histórico remoto removido. Reconecte a conta para inicializar.')
  const {local,plan,packed,legacy}=await historyPlan(db,{suffix:db.suffix,file:remote.file,data:remote.data})
  if(packed) await write(account,packed,remote.file)
  // Commit chats before optional data. Broken profile JSON, document transfers
  // and visible exports must never hide a successful history merge.
  const applied=await db.applyCloud(local,plan.changes,plan.next,remote.file.id)
  const revisions=new Map(applied.recent.map(row=>[row.id,row.version]))
  async function readChat(id:string) {
    return plan.changes.get(id) ?? legacy.get(id) ?? db.syncedChat(id,revisions.get(id))
  }
  const code=(await checksum(utf8.encode(remote.file.id))).slice(0,8)
  await receive?.(plan.changes,plan.chats.length,code)
  let warning=''
  let profileChanged=false
  let profileVersion:Version|undefined
  let wrote=plan.upload
  if(store) try {
    const file=await find(account,profileFile)
    profileVersion=file
    if(!file && Object.keys(JSON.parse(store.getItem('lume.syncBase.1'+db.suffix)??'{}')).length)
      throw Error('O perfil privado foi removido do Drive. As preferências locais foram mantidas.')
    let data={}
    if(file) {
      const response=await request(account,root+'/files/'+file.id+'?alt=media')
      file.etag=response.headers.get('ETag') || undefined
      data=validateProfile(await decode(account,new Uint8Array(await response.arrayBuffer()),'lume-profile-1'))
    }
    const profile=await profilePlan(store,db.suffix,local.chats,data,new Set(plan.chats.map(c=>c.id)))
    const missing=await syncDocuments(account,store,profile.rows)
    if(missing) warning='Faltam documentos de VCS. Sincronize o aparelho onde foram adicionados.'
    if(profile.upload) {
      await write(account,profile.rows,file,profileFile)
      wrote=true
    }
    profile.verify()
    plan.copies+=profile.copies
    const original=new Map(local.chats.map(c=>[c.id,c]))
    const placements:Updates=new Map()
    for(const c of plan.chats) {
      const current=plan.changes.get(c.id) ?? original.get(c.id)
      const folder=profile.rows['place/'+c.id]
      if(current && folder!==current.folder) placements.set(c.id,{...await readChat(c.id),folder})
    }
    if(placements.size){
      await db.applyCloud(applied,placements,plan.next,remote.file.id)
      for(const [id,c] of placements)plan.changes.set(id,c)
    }
    profile.commit()
    profileChanged=profile.changed
    if(placements.size)await receive?.(placements,plan.chats.length,code)
  } catch(error) {
    warning='Histórico salvo. Perfil ou documentos pendentes. '+(error instanceof Error && error.constructor===Error?error.message:'Verifique os ajustes e o espaço disponível.')
  }
  if(account.exports || account.jsonCopies===true) {
    try { await exportChats(account,plan.chats,plan.next,readChat) }
    catch { warning+=' Histórico sincronizado. Cópias pendentes. Confira as permissões e se a pasta Lume é privada.' }
  }
  // After a write, read back on the next cycle before trusting a version.
  if(store && !wrote && !warning) lastRead.set(account,{id:account.id,history:remote.file,profile:profileVersion})
  return {profileChanged,changes:plan.changes,copies:plan.copies,warning,count:plan.chats.length,code}
}
