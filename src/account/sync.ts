import {logic,postLogicJob} from '../platform/logic.ts'
import {documentFile,documentMark} from '../vcs/extensions.ts'
import {decodeBytes} from './syncCodec.ts'
import {profilePlan,validateProfile,importPreferences,profilePlacements} from './profile.ts'
import { exportParts, type Conversation } from '../chat/chat.ts'
import {locale} from '../ui/i18n.ts'
import {resolveModel} from '../../shared/models.ts'
import { openWorkspace, type Workspace } from '../history/workspace.ts'
import {base64,compress,decompress,maxFile,historyDelta,sharedChat,unpack,type HistoryJob,type HistoryResult} from './syncHistory.ts'
export {mergeHistory} from './syncHistory.ts'

import { renew, type Session } from './oauth.ts'

export type Account = Session & { pass:string, id:string, email?:string, exports?:boolean, jsonCopies?:boolean, folder?:string }
const utf8 = new TextEncoder()
async function derive(password:string, salt:Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},key,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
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
      postLogicJob(worker,job)
    })
    if(result)return result
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
  // Some embedded browsers block workers. The fallback checks the same snapshot.
  return historyDelta(db,job)
}

function multipart(metadata:object,content:Blob) {
  const boundary=crypto.randomUUID()
  return new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata),
    '\r\n--'+boundary+'\r\nContent-Type: '+content.type+'\r\n\r\n',content,'\r\n--'+boundary+'--\r\n'],
    {type:'multipart/related; boundary='+boundary})
}


type StoragePair=Pick<Storage,'getItem'|'setItem'>
type Updates=Map<string,Conversation|undefined>
type Synced={profileChanged:boolean,deskImports:number,changes:Updates,copies:number,jsonWrites?:number,warning:string,count:number,code:string}

async function checksum(bytes:Uint8Array<ArrayBuffer>) {
  return base64(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
}

// Host capabilities only. Drive paths, document chunks, revision checks,
// privacy rules, merge order and publication of cache stamps live in Rust.
const io={
  lastRead:new WeakMap<Account,object>(),
  exportsByAccount:new WeakMap<Account,object>(),
  maxFile,renew,multipart,historyPlan,sharedChat,compress,unpack,decompress,
  validateProfile,profilePlan,profilePlacements,importPreferences,
  async deskPlan(suffix:string,remote:unknown){
    const {deskPlan}=await import('../studio/deskSync.ts')
    return deskPlan(suffix,remote)
  },
  async importDesks(suffix:string){
    const {deskPlan}=await import('../studio/deskSync.ts')
    const local=await deskPlan('')
    if(local.data.entries.length)await (await deskPlan(suffix,local.data,true)).commit()
  },
  documentFile,documentMark,base64,checksum,locale,
  query:(params:Record<string,string>)=>new URLSearchParams(params).toString(),
  request(token:string,route:string,init?:RequestInit){
    return fetch('https://www.googleapis.com'+route,{
      ...init,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(45000),
      referrerPolicy:'no-referrer',headers:{...init?.headers,Authorization:'Bearer '+token}
    })
  },
  random:(size:number)=>crypto.getRandomValues(new Uint8Array(size)),
  async encrypt(pass:string,salt:Uint8Array<ArrayBuffer>,iv:Uint8Array<ArrayBuffer>,aad:string,data:ArrayBuffer){
    return crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(aad)},await derive(pass,salt),data)
  },
  async decrypt(pass:string,salt:Uint8Array<ArrayBuffer>,iv:Uint8Array<ArrayBuffer>,aad:string,data:Uint8Array<ArrayBuffer>){
    return crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:utf8.encode(aad)},await derive(pass,salt),data)
  },
  historyCode:async(id:string)=>(await checksum(utf8.encode(id))).slice(0,8),
  open:(suffix:string)=>openWorkspace(()=>{},suffix),
  reader:(db:Workspace,changes:Updates,legacy:Updates,revisions:Map<string,string|undefined>)=>
    (id:string)=>logic().read_revision(db,changes,legacy,revisions,id),
  message:(error:unknown)=>error instanceof Error && error.constructor===Error?error.message:'Verifique os ajustes e o espaço disponível.',
  fileBytes:async(file:File,start:number,end:number)=>new Uint8Array(await file.slice(start,end).arrayBuffer()),
  file:(parts:Blob[],name:string,type:string)=>new File(parts,name,{type}),
  blob:(parts:BlobPart[],type:string)=>new Blob(parts,{type}),
  decodeBytes,
  markdown:(chat:Conversation)=>exportParts(chat,undefined,true),
  pretty:(data:unknown)=>JSON.stringify(data,null,2),
  modelLabel:(model:string)=>resolveModel(model)?.label??model,
  filename(title:string,id:string,format:string){
    const label=title.replace(/[\\/:*?"<>|\s]+/g,' ').trim().slice(0,64)
    return (label||'Conversa')+' · '+id.slice(0,8)+'.'+format
  },
  async digest(body:Blob){
    const digest=await crypto.subtle.digest('SHA-256',await body.arrayBuffer())
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  }
}

export function watchDrive(refresh:(probe:boolean)=>void) {
  const clock=new (logic().DriveClock)()
  let pending:ReturnType<typeof setTimeout>|undefined
  let disposed=false
  function dispatch(action:string,delay=0){
    if(action==='skip')return
    clearTimeout(pending)
    if(action==='timer')pending=setTimeout(flush,delay)
    else refresh(false)
  }
  function flush(){if(!disposed)dispatch(clock.flush(Date.now()))}
  function schedule(delay=650){if(!disposed)dispatch(clock.schedule(delay,document.hidden,Date.now()),delay)}
  function hide(){if(!disposed)dispatch(clock.hide())}
  function check(){if(!disposed && clock.probe(document.hidden,Date.now()))refresh(true)}
  function visibility(){if(document.hidden)hide();else check()}
  const timer=setInterval(check,15000)
  window.addEventListener('online',flush)
  window.addEventListener('focus',check)
  window.addEventListener('pageshow',check)
  window.addEventListener('pagehide',hide)
  document.addEventListener('visibilitychange',visibility)
  schedule(150)
  return {schedule,completed:()=>schedule(0),dispose(){
    if(disposed)return
    disposed=true
    clearTimeout(pending)
    clearInterval(timer)
    clock.free()
    window.removeEventListener('online',flush)
    window.removeEventListener('focus',check)
    window.removeEventListener('pageshow',check)
    window.removeEventListener('pagehide',hide)
    document.removeEventListener('visibilitychange',visibility)
  }}
}

export function remoteChanged(account:Account):Promise<boolean>{
  return logic().remote_changed(io,account)
}
export function verifyDriveIdentity(account:Account):Promise<void>{
  return logic().verify_drive(io,account)
}
export function syncDocuments(account:Account,store:StoragePair,rows:Record<string,string>):Promise<number>{
  return logic().sync_documents(io,account,store,rows)
}
export function copyLocalHistory(account:Account,local:Workspace,connected?:Workspace):Promise<void>{
  return logic().copy_local(io,account,local,connected,typeof localStorage==='undefined'?undefined:localStorage)
}
export function connect(account:Account):Promise<Account>{
  return logic().connect_drive(io,account)
}
export function sync(db:Workspace,account:Account,store?:StoragePair,
  receive?:(changes:Updates,count:number,historyCode:string)=>Promise<void>):Promise<Synced>{
  return logic().sync_drive(io,db,account,store,receive)
}
