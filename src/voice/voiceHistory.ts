import type {ToolEvent} from './voiceTools.ts'
import {applyEvent,estimate,newAnswer,type Conversation,type Turn} from '../chat/chat.ts'
import {isRecord,PublicError} from '../../server/transport.ts'
import {measured,timed,type Usage,type Expense,type HistoryMessage} from '../../shared/media.ts'
import {t} from '../ui/i18n.ts'
import type {Attachment,Message} from '../../shared/types.ts'

function content(m:Message){
  return [m.text,...m.files?.filter(f=>f.mime==='text/plain').map(f=>f.name+'\n'+f.data)??[]].filter(Boolean).join('\n\n')
}
export function voiceSeed(chat:Conversation,limit:number,live:boolean,extra:string,refs:Attachment[]=[]){
  const instructions=[chat.settings.system,extra].filter(Boolean).join('\n\n')
  // Leave headroom for subsequent speech and protocol framing.
  let remaining=Math.floor(limit*.8)-estimate(instructions)
  const error=()=>new PublicError(t('O contexto fixado excede o limite de voz. Reduza as instruções ou as mensagens fixadas.','Pinned context exceeds the voice limit. Reduce instructions or pinned messages.','El contexto fijado supera el límite de voz. Reduce las instrucciones o los mensajes fijados.'))
  if(remaining<0)throw error()
  if(live)remaining=Math.min(7500,remaining)
  const history:HistoryMessage[]=[]
  const selected=new Map<number,HistoryMessage[]>()
  let clipped=false
  let slots=live?128:Infinity
  function include(i:number){
    const turn=chat.turns[i]
    const pair=[turn.prompt,turn.answer].map(m=>({role:m.role,text:content(m)})).filter(m=>m.text.trim())
    if(i===chat.turns.length-1 && !turn.pinned && pair.length && pair.reduce((n,m)=>n+estimate(m.text)+8,0)>remaining){
      // Do not silently start a new conversation when the latest file alone is too large.
      for(const m of pair)m.text=m.role==='user'?turn.prompt.text:turn.answer.text
      if(pair.some(m=>!m.text.trim()) || pair.reduce((n,m)=>n+estimate(m.text)+8,0)>remaining)throw error()
      clipped=true
    }
    const cost=pair.reduce((n,m)=>n+estimate(m.text)+8,0)
    if(cost>remaining || pair.length>slots)return false
    selected.set(i,pair)
    slots-=pair.length;remaining-=cost
    return true
  }
  chat.turns.forEach((turn,i)=>{if(turn.pinned && !include(i))throw error()})
  for(let i=chat.turns.length-1;i>=0;i--)if(!selected.has(i)&&!include(i))break
  let included=0
  for(const ref of refs){
    if(ref.mime!=='text/plain')continue
    const text=ref.name+'\n'+ref.data
    if(!slots||estimate(text)+8>remaining)continue
    history.push({role:'user',text})
    included++;slots--;remaining-=estimate(text)+8
  }
  for(const i of [...selected.keys()].sort((a,b)=>a-b))history.push(...selected.get(i)!)
  return {instructions,history,remaining,clipped,omitted:chat.turns.length-selected.size,included}
}

export type SessionUpdate={id:string,turns:Turn[],expenses:Expense[]}
export function withVoice(chat:Conversation,update:SessionUpdate):Conversation{
  const expenses=[...Array.isArray(chat.expenses)?chat.expenses.filter(e=>e.session!==update.id):[],...update.expenses]
  return {...chat,updated:Date.now(),usageValid:false,expenses,
    turns:[...chat.turns.filter(turn=>turn.voiceSession!==update.id),...update.turns]}
}
type Pair={events?:ToolEvent[],previous?:Usage[],prefix?:string,user:string,ai:string,time:number,usage?:Usage,transcription?:Expense,response?:string,item?:string}
const blank=():Pair=>({user:'',ai:'',time:Date.now()})

// Associate by provider IDs, not transcript arrival order. A completion may
// arrive after the next utterance or replace partial text already displayed.
export function voiceJournal(model:string){
  const id=crypto.randomUUID()
  const live=model.startsWith('gpt-live-1.')
  const pairs:Pair[]=[]
  const pieces:{at:number,user:boolean,text:string}[]=[]
  const items=new Map<string,Pair>(),responses=new Map<string,Pair>()
  let duration:Usage|undefined
  let continuation:Pair|undefined
  function record(event:ToolEvent){
    // Live transcripts are sorted when taking a snapshot. Bind the event to the current spoken turn.
    if(live)snapshot()
    const current=continuation??pairs.at(-1)??create()
    ;(current.events??=[]).push(event)
  }
  function create(){
    const pair=blank()
    pairs.push(pair)
    return pair
  }
  function ingest(e:Record<string,unknown>){
    const type=e.type
    if(live){
      if(type==='session.closed'||type==='session.usage.updated'){
        const fresh=measured('audio',e.usage)
        if(fresh)duration=fresh
        return !!fresh
      }
      if((type!=='session.input_transcript.delta'&&type!=='session.output_transcript.delta')||typeof e.delta!=='string')return false
      const at=typeof e.start_ms==='number'?e.start_ms:pieces.length
      pieces.push({user:type==='session.input_transcript.delta',text:e.delta,at})
      return true
    }
    if(type==='input_audio_buffer.committed'||type==='conversation.item.input_audio_transcription.completed'||
       type==='conversation.item.input_audio_transcription.failed'){
      if(type==='input_audio_buffer.committed')continuation=undefined
      const item=typeof e.item_id==='string'?e.item_id:''
      const pair=(item && items.get(item))||pairs.find(p=>!p.item&&!p.user)||create()
      if(item){pair.item=item;items.set(item,pair)}
      if(type==='input_audio_buffer.committed')return false
      if(typeof e.transcript==='string')pair.user=e.transcript
      if(type==='conversation.item.input_audio_transcription.completed')
        pair.transcription={model:'gpt-transcribe',usage:measured('audio',e.usage),finishedAt:Date.now()}
      return true
    }
    if(type!=='response.created' && type!=='response.done' && type!=='response.output_audio_transcript.done' &&
       type!=='response.output_audio_transcript.delta' && type!=='response.audio_transcript.done')return false
    const response=isRecord(e.response)?e.response:{}
    const key=String(e.response_id??response.id??'')
    if(continuation && key && !responses.has(key)){
      const prior=continuation
      continuation=undefined
      if(prior.usage)prior.previous=[...prior.previous??[],prior.usage]
      prior.usage=undefined
      prior.prefix=prior.ai?prior.ai.trimEnd()+' ':''
      prior.ai=prior.prefix
      prior.response=key
      responses.set(key,prior)
    }
    const pair=(key && responses.get(key))||pairs.findLast(p=>!p.response)||create()
    if(key && pair.response && pair.response!==key)return false
    if(key){pair.response=key;responses.set(key,pair)}
    if(type==='response.created')return false
    if(typeof e.delta==='string')pair.ai+=e.delta
    if(typeof e.transcript==='string')pair.ai=(pair.prefix??'')+e.transcript
    if(type==='response.done'){
      pair.usage=measured('audio',response.usage)
      if(Array.isArray(response.output)){
        const text=response.output.flatMap(m=>Array.isArray(m?.content)?m.content:[]).map(c=>c?.transcript??c?.text??'').join('')
        if(text)pair.ai=(pair.prefix??'')+text
        if(response.status==='completed'&&response.output.some(m=>m?.type==='function_call') && pair===pairs.at(-1))continuation=pair
      }
    }
    pair.time=Date.now()
    return true
  }
  function snapshot(fallbackSeconds?:number):SessionUpdate{
    if(live){
      pieces.sort((a,b)=>a.at-b.at)
      let index=-1,lastAi=false
      for(const part of pieces){
        if(index<0||part.user&&lastAi){
          index++
          if(!pairs[index])create()
          pairs[index].user='';pairs[index].ai=''
        }
        const row=pairs[index]
        if(part.user)row.user+=part.text
        else row.ai+=part.text
        lastAi=!part.user
      }
      pairs.length=index+1
    }
    const expenses:Expense[]=[]
    const turns:Turn[]=[]
    for(const pair of pairs){
      if(pair.transcription)expenses.push({...pair.transcription,session:id})
      if(!pair.user.trim()&&!pair.ai.trim()){
        for(const usage of pair.previous??[])expenses.push({model,session:id,usage,finishedAt:pair.time})
        if(pair.usage)expenses.push({model,session:id,usage:pair.usage,finishedAt:pair.time})
        continue
      }
      const base=(pair.events??[]).reduce((answer,event)=>applyEvent(answer,event,0),newAnswer(model))
      const answer={...base,text:pair.ai,finishedAt:pair.time,usage:pair.usage,priorUsage:pair.previous}
      turns.push({voiceSession:id,prompt:{role:'user',text:pair.user},answer})
    }
    if(live && (duration || fallbackSeconds))expenses.push({model,session:id,usage:duration?structuredClone(duration):timed(fallbackSeconds!,true),finishedAt:Date.now()})
    return {id,turns,expenses}
  }
  return {snapshot,ingest,record}
}
