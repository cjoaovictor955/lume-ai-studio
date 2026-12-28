import {decodeBase64} from '../platform/base64.ts'
import {voiceActions,type Action} from '../vcs/automation.ts'
import {reply} from '../chat/chat.ts'
import {isRecord} from '../../server/transport.ts'
import {liveBackend} from '../../shared/audio.ts'
import type {Expense} from '../../shared/media.ts'
import type {Settings,ChatEvent,Attachment} from '../../shared/types.ts'
import {t} from '../ui/i18n.ts'

export type ToolEvent=Extract<ChatEvent,{type:'activity'|'search'|'source'|'code'}>
export type VoiceTools=Awaited<ReturnType<typeof prepareTools>>
const helper='gpt-5.4-mini'
type RecordEvent=(event:ToolEvent)=>void
export async function prepareTools(suffix:string,settings:Settings,signal:AbortSignal,
  charge:(expense:Expense)=>void,record:RecordEvent){
  const tools=await voiceActions(suffix,settings,signal)
  const {limit,rounds}=tools.limits()
  if(limit && rounds)for(const kind of ['web','code'] as const){
    if(!settings[kind])continue
    const web=kind==='web'
    const label=web?t('Pesquisar na web','Search the web','Buscar en la web'):t('Executar código','Run code','Ejecutar código')
    const name='lume_'+kind+'_0'
    tools.enabled.set(name,{label,spec:{name,description:web?'Search the public web. Query only. Never include private data.':
      'Compute or analyze data in an isolated Python container. Provide a self-contained task.',
      parameters:{type:'object',properties:{query:{type:'string',maxLength:4000}},required:['query'],additionalProperties:false}},
      run:async({query},operation=signal)=>{
        if(typeof query!=='string'||!query.trim()||query.length>4000)throw Error('query')
        let text='',complete=false,used=false
        const links:string[]=[]
        // Forward only the requested task. The delegate gets no chat, credentials or VCS files.
        const request={provider:'openai' as const,model:helper,system:'',messages:[{role:'user' as const,
          text:(web?'Search the web for the following query and cite sources. ':'Use the code interpreter for this task. ')+query}],
          effort:'auto' as const,maxTokens:2400,toolLimit:1,web,code:!web,image:false,...(!web && {memory:'1g' as const})}
        for await(const event of reply(request,operation)){
          operation.throwIfAborted()
          switch(event.type){
            case 'search':case 'code':case 'source':
              used=true
              record(event)
              if(event.type==='source')links.push(event.url)
              break
            case 'usage':
              used ||= !!event.webCalls
              charge({model:helper,usage:event,finishedAt:Date.now()})
              break
            case 'text':text+=event.delta;break
            case 'done':complete=true;break
            case 'error':throw Error('tool')
          }
        }
        if(!used||!complete||!text.trim())throw Error('missing result')
        return [text,...links.slice(0,6)].join('\n')
      }})
  }
  return tools
}

// Leave space for the JSON envelope and the data channel's negotiated SCTP limit.
export async function voiceImage(file:Attachment,bytes:number){
  const url='data:'+file.mime+';base64,'+file.data
  if(!file.mime.startsWith('image/'))throw Error('image')
  if(url.length<=bytes)return url
  const bitmap=await createImageBitmap(new Blob([decodeBase64(file.data)],{type:file.mime}))
  const canvas=document.createElement('canvas')
  try{
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error('canvas')
    for(let edge=Math.min(1440,Math.max(bitmap.width,bitmap.height));edge>=96;edge=Math.floor(edge*.74)){
      const scale=edge/Math.max(bitmap.width,bitmap.height)
      canvas.width=Math.max(1,Math.round(bitmap.width*scale))
      canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const resized=canvas.toDataURL('image/jpeg',.8)
      if(resized.length<=bytes)return resized
    }
    throw Error('size')
  }finally{bitmap.close();canvas.width=0;canvas.height=0}
}

type Hooks={live:boolean,signal:AbortSignal,send:(event:object)=>void,maxBytes:()=>number,
  status:(label:string)=>void,record:RecordEvent,charge:(expense:Expense)=>void}
type Call={name:string,call_id:string,arguments:string}
function call(item:unknown):item is Call{
  return isRecord(item)&&item.type==='function_call' && (!item.status||item.status==='completed') &&
    typeof item.call_id==='string'&&item.call_id.length>0&&item.call_id.length<=256 &&
    typeof item.name==='string'&&typeof item.arguments==='string'
}
export function toolSession(tools:VoiceTools,h:Hooks){
  const handled=new Set<string>(),completed=new Set<string>()
  const delegated=new Map<string,Call[]>()
  let operation=new AbortController(),used=0,round=0,speaking=false
  const repeated=new Set<string>()
  function reset(){
    operation.abort()
    delegated.clear()
    operation=new AbortController()
    repeated.clear()
    used=round=0
    h.status('')
  }
  async function execute(calls:Call[]){
    const pending=calls.filter(c=>{
      if(handled.has(c.call_id))return false
      handled.add(c.call_id)
      return true
    })
    if(!pending.length || operation.signal.aborted)return
    const signal=AbortSignal.any([h.signal,operation.signal])
    const {rounds}=tools.limits()
    const exhausted=++round>rounds
    for(const c of pending){
      if(signal.aborted)return
      let text='Tool unavailable or limit reached. Do not repeat.',image=''
      const action:Action|undefined=tools.enabled.get(c.name)
      const limits=tools.limits()
      if(action && !exhausted && round<=limits.rounds && used<limits.limit && c.arguments.length<=65536){
        used++
        try{
          const args:unknown=JSON.parse(c.arguments)
          const key=JSON.stringify([c.name,args])
          if(!isRecord(args)||repeated.has(key))throw Error('arguments')
          repeated.add(key)
          h.status(action.label)
          h.record({type:'activity',label:action.label})
          const bounded=AbortSignal.any([signal,AbortSignal.timeout(90000)])
          const checkResult=()=>{
            bounded.throwIfAborted()
            const current=tools.limits()
            if(used>current.limit||round>current.rounds)throw Error('permission')
            action.check?.()
          }
          action.check?.()
          const result=await action.run(args,bounded)
          checkResult()
          if(typeof result==='string')text=result||'(empty)'
          else {
            const picture=result.find(file=>file.mime.startsWith('image/'))
            const parts=result.filter(file=>file.mime==='text/plain').map(file=>file.name+'\n'+file.data)
            if(picture){
              image=await voiceImage(picture,Math.min(240000,h.maxBytes()-4096))
              checkResult()
              parts.unshift(picture.name+(result.length>1?' (first image only)':''))
            }
            text=parts.join('\n\n')||'No matching content'
          }
        }catch{
          if(signal.aborted)return
          image=''
          text='Tool failed or permission changed. Tell the user. Do not repeat.'
          h.record({type:'activity',label:action.label+' · '+t('indisponível','unavailable','no disponible')})
        }
      }
      if(signal.aborted)return
      const max=Math.min(16000,Math.floor((h.maxBytes()-(h.live?image.length:0)-2048)/6))
      const value=text.length>max?text.slice(0,Math.max(0,max-20))+'… [truncated]':text
      const output=h.live && image?[{type:'input_text',text:value},{type:'input_image',image_url:image}]:value
      h.send({type:h.live?'response.item.create':'conversation.item.create',item:{type:'function_call_output',call_id:c.call_id,output}})
      if(!h.live && image)h.send({type:'conversation.item.create',item:{type:'message',role:'user',
        content:[{type:'input_image',image_url:image}]}})
    }
    h.status('')
    const limits=tools.limits()
    const last=round>=limits.rounds || used>=limits.limit
    if(!exhausted)h.send({type:'response.create',...(!h.live && last && {response:{tool_choice:'none'}})})
  }
  async function ingest(e:Record<string,unknown>){
    if(h.signal.aborted)return
    if(!h.live){
      if(e.type==='input_audio_buffer.speech_started'||e.type==='input_audio_buffer.committed')reset()
      if(e.type==='response.done'&&isRecord(e.response)&&e.response.status==='completed'&&Array.isArray(e.response.output)){
        await execute(e.response.output.filter(call))
      }
      return
    }
    if(e.type==='session.output_transcript.delta')speaking=true
    if(e.type==='session.input_transcript.delta' && (speaking||used>0||delegated.size)){speaking=false;reset()}
    if(e.type!=='response.event'||!isRecord(e.event))return
    const nested=e.event
    const response=isRecord(nested.response)?nested.response:{}
    const id=String(e.delegation_id??'')
    if(nested.type==='response.output_item.done' && call(nested.item)){
      const list=delegated.get(id)??[]
      list.push(nested.item);delegated.set(id,list)
    }
    if(nested.type==='response.failed'||nested.type==='response.cancelled'||nested.type==='response.incomplete')delegated.delete(id)
    if(nested.type==='response.completed' && typeof response.id==='string' && !completed.has(response.id)){
      completed.add(response.id)
      const u=response.usage
      if(isRecord(u)&&typeof u.input_tokens==='number'&&typeof u.output_tokens==='number')
        h.charge({model:liveBackend,finishedAt:Date.now(),usage:{type:'usage',input:u.input_tokens,output:u.output_tokens,
          cached:isRecord(u.input_tokens_details)&&typeof u.input_tokens_details.cached_tokens==='number'?u.input_tokens_details.cached_tokens:undefined}})
      const calls=delegated.get(id)??[]
      delegated.delete(id)
      await execute(calls)
    }
  }
  // Descriptions can include names of private files. Recheck after SDP negotiation.
  function specs(){
    const {limit,rounds}=tools.limits()
    if(!limit || !rounds)return undefined
    return Array.from(tools.enabled.values(),action=>{
      action.check?.()
      return action.spec
    })
  }
  return {ingest,specs,cancel:()=>operation.abort()}
}
