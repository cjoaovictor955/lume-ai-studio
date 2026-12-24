import {webuiMask} from '../media/pixels.ts'
import { forgetStudio, isModelId, registerStudio, studioModel } from '../../shared/models.ts'
import type { ChatEvent, ChatRequest, Message } from '../../shared/types.ts'
import { completion } from '../../server/providers/compatible.ts'
import { generate, dataPart } from '../../server/providers/images.ts'
import { isRecord, PublicError, streamJSON, upstreamError } from '../../server/transport.ts'
import { persist, unlock } from '../account/vault.ts'

export type Profile = {
  id:string, kind:'chat'|'images'|'sd', base:string, model:string, name:string, context?:number, stream?:boolean
}
type PrivateProfile=Profile & {key:string}
let saved:Profile[]=[]
export function profiles():Profile[] {
  return saved.map(item=>({...item}))
}
export function address(input:string) {
  let url:URL
  try {url=new URL(input.trim())} catch {throw new PublicError('Informe a URL base do servidor.')}
  const loopback=url.hostname==='127.0.0.1' || url.hostname==='localhost'
  if((url.protocol!=='https:' && !(loopback && url.protocol==='http:')) ||
      url.username || url.password || url.search || url.hash || url.hostname==='lume.invalid')
    throw new PublicError('Use HTTPS ou HTTP em localhost. Remova credenciais, consultas e fragmentos da URL.')
  return url.origin+url.pathname.replace(/\/+$/,'')
}
function validate(profile:PrivateProfile) {
  const {kind,id,model,name,key,context}=profile
  if(!['chat','images','sd'].includes(kind) || typeof model!=='string' || (!model.trim() && kind!=='sd') ||
     typeof key!=='string' || (profile.stream!==undefined && typeof profile.stream!=='boolean') ||
     !name.trim() || !id.startsWith(kind==='chat'?'@studio:chat-':'@studio:img-') ||
     !/^@studio:(img|chat)-[a-f0-9-]{36}$/.test(id) ||
     (key && (!/^[!-~]+$/.test(key) || name.includes(key) || model.includes(key) || profile.base.includes(key))) ||
     (context!==undefined && (!Number.isSafeInteger(context) || context<256 || context>100000000)))
    throw new PublicError('Confira o modelo, o nome, a janela e a credencial da conexão.')
  return {id,kind,model,name,key,context,stream:profile.stream,base:address(profile.base)}
}
function install(next:PrivateProfile[]) {
  for(const entry of saved) forgetStudio(entry.id)
  saved=next.map(({key:_,...profile})=>profile)
  for(const {id,name,context} of saved) registerStudio(studioModel(id,name,context))
}
// Hold the lock only while reading or changing the vault, never during inference.
let queue=Promise.resolve()
function exclusive<T>(operation:()=>Promise<T>):Promise<T> {
  if(globalThis.navigator?.locks) return navigator.locks.request('lume:connections',operation)
  const result=queue.then(operation)
  queue=result.then(()=>{},()=>{})
  return result
}
async function readConnections():Promise<PrivateProfile[]> {
  try {
    const value=await unlock('connections')
    const list:unknown=value===undefined?[]:JSON.parse(value)
    if(!Array.isArray(list)) throw Error()
    const entries=list.map(validate)
    if(new Set(entries.map(p=>p.id)).size!==entries.length) throw Error()
    return entries
  } catch {
    install([])
    throw new PublicError('Não foi possível ler as conexões do cofre deste aparelho.')
  }
}
export async function loadConnections() {
  await exclusive(async()=>install(await readConnections()))
}
function editConnections(edit:(list:PrivateProfile[])=>PrivateProfile[]) {
  return exclusive(async()=>{
    const next=edit(await readConnections())
    await persist('connections',next.length?JSON.stringify(next):undefined)
    install(next)
  })
}
export async function addConnection(input:Omit<PrivateProfile,'id'>) {
  const id='@studio:'+(input.kind==='chat'?'chat-':'img-')+crypto.randomUUID()
  const entry=validate({...input,id})
  await editConnections(list=>[...list,entry])
  return id
}
export async function removeConnection(id:string) {
  await editConnections(list=>list.filter(p=>p.id!==id))
}
const headers=(key:string):Record<string,string>=>key?{Authorization:'Bearer '+key}:{}
export async function discoverModels(base:string,key:string,sd:boolean,signal:AbortSignal) {
  signal.throwIfAborted()
  const root=address(base)
  if(key && (!/^[!-~]+$/.test(key) || root.includes(key))) throw new PublicError('Confira a credencial e o endereço da conexão.')
  const endpoint=root+(sd?'/sdapi/v1/sd-models':'/models')
  let response:Response
  try {
    response=await fetch(endpoint,{headers:headers(key),signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  } catch {
    signal.throwIfAborted()
    throw new PublicError('Não foi possível consultar o servidor. Confira o endereço e as permissões de CORS ou digite o ID.')
  }
  if(!response.ok) throw new PublicError(upstreamError(response.status,response.headers.get('retry-after')))
  let reply:unknown
  try {reply=await response.json()}
  catch {
    signal.throwIfAborted()
    throw new PublicError('Catálogo inválido.')
  }
  signal.throwIfAborted()
  const items=sd?reply:isRecord(reply)?reply.data:undefined
  if(!Array.isArray(items)) throw new PublicError('Catálogo inválido.')
  const found=new Map<string,number|undefined>()
  for(const item of items){
    if(!isRecord(item)) continue
    const id=sd?item.title:item.id
    if(typeof id!=='string' || (key && id.includes(key))) continue
    if(sd ? !id.trim() || id!==id.trim() || id.length>512 || /[\p{Cc}\p{Cf}]/u.test(id) : !isModelId(id)) continue
    const length=item.context_length ?? item.max_context_length ?? item.context_window
    const context=typeof length==='number' && Number.isSafeInteger(length) && length>=256 && length<=100000000?length:undefined
    if(found.get(id)===undefined) found.set(id,context)
  }
  return Array.from(found,([id,context])=>({id,context}))
}
function chatMessage(m:Message) {
  const files=m.files ?? []
  if(files.some(f=>f.mime==='application/pdf')) throw new PublicError('Converta o PDF para texto ou imagem nesta conexão.')
  const text=[m.text,...files.filter(f=>f.mime==='text/plain').map(f=>f.name+'\n'+f.data)].filter(Boolean).join('\n\n')
  const images=files.filter(f=>f.mime.startsWith('image/'))
  return {role:m.role,content:images.length?[{type:'text',text},...images.map(dataPart)]:text}
}
async function* single(url:string,key:string,body:object,signal:AbortSignal) {
  const res=await fetch(url,{method:'POST',signal,headers:{...headers(key),'Content-Type':'application/json'},
    body:JSON.stringify(body),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  if(!res.ok) throw new PublicError(upstreamError(res.status,res.headers.get('retry-after')))
  const answer=await res.json()
  const choice=answer.choices?.[0]
  yield {error:answer.error,usage:answer.usage,
    choices:[{error:choice?.error,delta:choice?.message,finish_reason:choice?.finish_reason}]}
}
export async function* runConnection(request:ChatRequest,signal:AbortSignal):AsyncGenerator<ChatEvent> {
  signal.throwIfAborted()
  if(request.provider!=='studio') throw new PublicError('Conecte o modelo neste dispositivo.')
  const profile=await exclusive(async()=>{
    const list=await readConnections()
    install(list)
    return list.find(p=>p.id===request.model)
  })
  if(!profile) throw new PublicError('Conecte o modelo neste dispositivo.')
  const {base,kind,key,model}=profile
  if(request.web || request.code || (kind==='chat' && request.image)) throw new PublicError('Ferramenta indisponível para esta conexão.')
  try {
    signal.throwIfAborted()
    if(kind!=='chat') {
      let input=request
      const file=request.messages.at(-1)?.files?.[0]
      if(kind==='sd' && file?.mask) {
        input={...request,messages:[{...request.messages.at(-1)!,files:[{...file,mask:await webuiMask(file.mask)},...request.messages.at(-1)!.files!.slice(1)]}]}
      }
      yield* generate(input,kind,base,model,key,signal)
      return
    }
    const messages:({role:'system',content:string}|ReturnType<typeof chatMessage>)[]=request.messages.map(chatMessage)
    if(request.system) messages.unshift({role:'system',content:request.system})
    const body={model,messages,tools:request.capabilities?.map(fn=>({type:'function',function:fn})),stream:profile.stream!==false,max_tokens:request.maxTokens,
      temperature:request.temperature,top_p:request.topP}
    const url=base+'/chat/completions'
    const chunks=body.stream?streamJSON(url,headers(key),body,signal):single(url,key,body,signal)
    for await(const event of completion(chunks,'studio',model,key)) {
      signal.throwIfAborted()
      yield event
    }
  } catch(error) {
    signal.throwIfAborted()
    if(error instanceof PublicError) throw error
    throw new PublicError('Falha na conexão. Confira o endereço, o servidor, o formato da resposta e a permissão CORS para este app.')
  }
}
