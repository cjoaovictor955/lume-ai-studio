import {inputPart,measured,timed,type Expense,type HistoryMessage} from '../../shared/media.ts'
import {voiceJournal,type SessionUpdate} from './voiceHistory.ts'
import {bindings,ensureLogic} from '../platform/logic.ts'
import {type AudioRequest,type AudioResult} from '../../shared/audio.ts'
import {isRecord,PublicError} from '../../server/transport.ts'
import {prepareTools,toolSession} from './voiceTools.ts'
import type {Settings} from '../../shared/types.ts'
import {pages} from '../chat/chat.ts'
import {t} from '../ui/i18n.ts'

export async function requestAudio(request:AudioRequest,signal:AbortSignal):Promise<AudioResult>{
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(request.mode==='realtime'?30000:600000)])
  if(pages)return (await import('../models/direct.ts')).directAudio(request,bounded)
  const response=await fetch('/api/audio',{method:'POST',signal:bounded,redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Lume':'1'},body:JSON.stringify(request)})
  const data=await response.json()
  if(!response.ok)throw new PublicError(data.message)
  return data
}

export async function microphone(signal:AbortSignal){
  if(!navigator.mediaDevices?.getUserMedia)throw new PublicError(t('Microfone indisponível neste navegador.','Microphone unavailable in this browser.','Micrófono no disponible en este navegador.'))
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false})
  const stop=()=>stream.getTracks().forEach(track=>track.stop())
  if(signal.aborted){stop();signal.throwIfAborted()}
  signal.addEventListener('abort',stop,{once:true})
  return stream
}

export function caption(event:unknown):{speaker:'user'|'ai',text:string,fragment:boolean}|undefined{
  ensureLogic()
  return bindings.voice_caption(event)
}

export type Phase='listen'|'hear'|'think'|'speak'
type Route='error'|'ready'|{text:string,complete:boolean}|{phase?:Phase,delta:boolean,closed:boolean}
type Interaction={settings:Settings,suffix:string,phase:(value:Phase)=>void,tool:(value:string)=>void,
  level:(value:number)=>void,playback:()=>void}
type Session=Omit<Extract<AudioRequest,{mode:'realtime'}>,'sdp'>
export async function connectVoice(config:Session,stream:MediaStream,player:HTMLAudioElement,signal:AbortSignal,
  connected:(finish?:()=>void)=>void,ended:(failure:boolean)=>void,transcript:(text:string,replace?:boolean)=>void,
  save:(update:SessionUpdate)=>void,charge:(expense:Expense)=>void,ui?:Interaction) {
  signal.throwIfAborted()
  const pc=new RTCPeerConnection()
  const channel=pc.createDataChannel('oai-events')
  ensureLogic()
  const journal=voiceJournal(config.model)
  const flow=new bindings.VoiceFlow(config.model)
  const {live,dictation}=flow
  let opened=false,started=0,dirty=false
  let pending:ReturnType<typeof setTimeout>|undefined
  const flush=()=>{
    clearTimeout(pending);pending=undefined
    const partial=flow.checkpoint(dirty,signal.aborted,opened)
    if(partial===undefined)return
    dirty=false
    const update=journal.snapshot(opened?(performance.now()-started)/1000:undefined)
    if(partial)for(const e of update.expenses)if(e.usage?.media)e.usage.media.partial=true
    if(update.turns.length||update.expenses.length)save(update)
    if(!signal.aborted)transcript(update.turns.flatMap(row=>[
      row.prompt.text && t('Você','You','Tú')+' · '+row.prompt.text,
      row.answer.text && t('IA','AI','IA')+' · '+row.answer.text
    ].filter(Boolean)).join('\n'),true)
  }
  let bridge:ReturnType<typeof toolSession>|undefined
  let meter:ReturnType<typeof setTimeout>|undefined
  async function sample(){
    if(!ui||signal.aborted||flow.finishing)return
    try{
      const stats=await pc.getStats()
      if(signal.aborted)return
      const source=flow.speaking()?'inbound-rtp':'media-source'
      let level=0
      stats.forEach(row=>{
        if(row.type===source && typeof row.audioLevel==='number')
          level=Math.max(level,row.audioLevel)
      })
      if(flow.silence(level))ui.phase('listen')
      if(!signal.aborted&&!flow.finishing)ui.level(Math.min(1,Math.sqrt(level)*1.6))
    }catch{return} // Animation still uses the session events if stats are unavailable.
    if(!signal.aborted&&!flow.finishing)meter=setTimeout(sample,120)
  }
  let timeout=setTimeout(()=>ended(true),45000)
  signal.addEventListener('abort',()=>{
    clearTimeout(timeout);clearTimeout(meter)
    try{
      flush()
      if(channel.readyState==='open' && live && !flow.finishing)channel.send('{"type":"session.close"}')
    }finally{
      flow.free()
      journal.dispose()
      pc.close()
      player.srcObject=null
    }
  },{once:true})
  pc.onconnectionstatechange=()=>{
    if(!signal.aborted && ['failed','closed','disconnected'].includes(pc.connectionState))ended(true)
  }
  // Keep actual microphone samples out of the session until history is acknowledged.
  const tracks=stream.getAudioTracks()
  tracks.forEach(track=>track.enabled=false)
  function listen(){
    if(signal.aborted)return
    clearTimeout(timeout)
    if(opened)return
    opened=true
    ui?.phase('listen');void sample()
    started=performance.now()
    tracks.forEach(track=>track.enabled=true)
    connected(()=>{
      bridge?.cancel()
      if(signal.aborted||flow.finishing)return
      const wait=flow.finish()
      if(dictation)stream.getAudioTracks().forEach(track=>track.enabled=false)
      else tracks.forEach(track=>track.stop())
      if(live||dictation){
        if(channel.readyState!=='open'){ended(true);return}
        channel.send(live?'{"type":"session.close"}':'{"type":"input_audio_buffer.commit"}')
      }else player.pause()
      if(wait)timeout=setTimeout(()=>ended(true),wait)
      else ended(false)
    })
  }
  channel.onopen=()=>{
    if(signal.aborted)return
    const queue:HistoryMessage[]|undefined=flow.history(config.history)
    if(!queue){listen();return}
    channel.bufferedAmountLowThreshold=65536
    let index=0
    const pump=()=>{
      if(signal.aborted)return
      try{
        while(index<queue.length && channel.bufferedAmount<131072 && channel.readyState==='open'){
          const item={...inputPart(queue[index++]),id:'hist'+index}
          if(index===queue.length)flow.await_seed(item.id)
          channel.send(JSON.stringify({type:'conversation.item.create',item}))
        }
      }catch{ended(true)}
    }
    channel.onbufferedamountlow=pump
    pump()
  }
  // While draining committed speech, losing the channel is an interruption,
  // just like reaching the timeout without receiving the remaining events.
  channel.onclose=()=>{if(!signal.aborted)ended(!opened||flow.finishing&&!flow.drained())}
  channel.onerror=()=>{if(!signal.aborted)ended(true)}
  channel.onmessage=e=>{
    if(signal.aborted)return
    let event
    try{event=JSON.parse(e.data)}catch{return}
    if(!isRecord(event))return
    const route:Route|undefined=flow.receive(event)
    if(!route)return
    if(route==='error'){ended(true);return}
    if(route==='ready'){listen();return}
    if('text' in route){
      if(!route.complete){transcript(route.text);return}
      const usage=measured('audio',event.usage)
      charge({model:config.model,usage:usage?.media?.seconds!==undefined?usage:timed((performance.now()-started)/1000,true),finishedAt:Date.now()})
      transcript(route.text,true)
      ended(false)
      return
    }
    if(!flow.finishing){
      if(route.phase)ui?.phase(route.phase)
      void bridge?.ingest(event).catch(()=>{if(!signal.aborted&&!flow.finishing)ended(true)})
    }
    if(journal.ingest(event)){
      if(route.closed)flow.confirm_usage()
      dirty=true
      if(route.delta)pending??=setTimeout(flush,550)
      else flush()
    }
    if(!signal.aborted&&(route.closed||flow.drained()))ended(false)
  }
  pc.ontrack=e=>{
    if(signal.aborted)return
    player.srcObject=e.streams[0]??new MediaStream([e.track])
    void player.play().catch(()=>{if(!signal.aborted)ui?.playback()})
  }
  stream.getAudioTracks().forEach(track=>{
    pc.addTrack(track,stream)
    track.onended=()=>{if(!signal.aborted&&!flow.finishing)ended(true)}
  })
  if(ui&&!dictation){
    const record=(event:import('./voiceTools.ts').ToolEvent)=>{
      if(signal.aborted)return
      journal.record(event)
      dirty=true
      pending??=setTimeout(flush,120)
    }
    const tools=await prepareTools(ui.suffix,ui.settings,signal,charge,record)
    signal.throwIfAborted()
    if(tools.enabled.size){
      bridge=toolSession(tools,{signal,live,status:ui.tool,record,charge,
        maxBytes:()=>Math.min(262144,pc.sctp?.maxMessageSize||65536),
        send:event=>{
          if(signal.aborted||flow.finishing)return
          if(channel.readyState!=='open')throw Error('channel')
          channel.send(JSON.stringify(event))
        }})
    }
  }
  const offer=await pc.createOffer()
  await pc.setLocalDescription(offer)
  signal.throwIfAborted()
  if(bridge)config={...config,tools:bridge.specs()}
  const result=await requestAudio({...config,history:live?config.history:undefined,sdp:offer.sdp!},signal)
  signal.throwIfAborted()
  if(!('sdp' in result))throw Error('SDP')
  await pc.setRemoteDescription({type:'answer',sdp:result.sdp})
}
