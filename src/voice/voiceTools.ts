import {decodeBase64} from '../platform/base64.ts'
import {voiceActions,type Action} from '../vcs/automation.ts'
import {reply} from '../chat/chat.ts'
import {bindings,ensureLogic} from '../platform/logic.ts'
import {liveBackend} from '../../shared/audio.ts'
import type {Expense,Usage} from '../../shared/media.ts'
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
type Command='reset'|{calls:Call[]}|{delegation:string,usage?:Usage}
export function toolSession(tools:VoiceTools,h:Hooks){
  ensureLogic()
  const plan=new bindings.VoiceToolPlan(h.live)
  let operation=new AbortController()
  // A hook can abort synchronously. Let the current stack unwind before freeing
  // the plan. The bounded signal blocks every resumption after an await.
  if(h.signal.aborted)plan.free()
  else h.signal.addEventListener('abort',()=>queueMicrotask(()=>plan.free()),{once:true})
  async function execute(pending:Call[]){
    if(!pending.length || operation.signal.aborted || h.signal.aborted)return
    const signal=AbortSignal.any([h.signal,operation.signal])
    const {rounds}=tools.limits()
    const exhausted=plan.begin(rounds)
    for(const c of pending){
      if(signal.aborted)return
      let text='Tool unavailable or limit reached. Do not repeat.',image=''
      const action:Action|undefined=tools.enabled.get(c.name)
      const limits=tools.limits()
      if(action && plan.reserve(exhausted,limits.limit,limits.rounds,c.arguments.length)){
        try{
          const args:Record<string,unknown>=plan.arguments_for(c.name,c.arguments)
          h.status(action.label)
          if(signal.aborted)return
          h.record({type:'activity',label:action.label})
          if(signal.aborted)return
          const bounded=AbortSignal.any([signal,AbortSignal.timeout(90000)])
          const checkResult=()=>{
            bounded.throwIfAborted()
            const current=tools.limits()
            if(!plan.within(current.limit,current.rounds))throw Error('permission')
            action.check?.()
          }
          checkResult()
          bounded.throwIfAborted()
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
      for(const event of plan.output(c.call_id,text,image,h.maxBytes())){
        if(signal.aborted)return
        h.send(event)
      }
    }
    if(signal.aborted)return
    h.status('')
    if(signal.aborted)return
    const limits=tools.limits()
    const next:object|undefined=plan.next_response(exhausted,limits.limit,limits.rounds)
    if(next && !signal.aborted)h.send(next)
  }
  async function ingest(e:Record<string,unknown>){
    if(h.signal.aborted)return
    const command:Command|undefined=plan.ingest(e)
    if(!command)return
    if(command==='reset'){
      operation.abort()
      plan.reset()
      operation=new AbortController()
      h.status('')
    }else if('calls' in command){
      await execute(command.calls)
    }else{
      if(command.usage)h.charge({model:liveBackend,finishedAt:Date.now(),usage:command.usage})
      if(!h.signal.aborted)await execute(plan.complete(command.delegation))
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
