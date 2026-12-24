import {inputPart,measured,timed,type Expense} from '../../shared/media.ts'
import {voiceJournal,type SessionUpdate} from './voiceHistory.ts'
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

export function caption(event:unknown){
  if(!isRecord(event))return
  if((event.type==='session.input_transcript.delta'||event.type==='session.output_transcript.delta') && typeof event.delta==='string')
    return {speaker:event.type==='session.input_transcript.delta'?'user':'ai',text:event.delta,fragment:true}
  if((event.type==='response.output_audio_transcript.done'||event.type==='response.audio_transcript.done'||
      event.type==='conversation.item.input_audio_transcription.completed') && typeof event.transcript==='string')
    return {speaker:event.type==='conversation.item.input_audio_transcription.completed'?'user':'ai',text:event.transcript,fragment:false}
}

export type Phase='listen'|'hear'|'think'|'speak'
type Interaction={settings:Settings,suffix:string,phase:(value:Phase)=>void,tool:(value:string)=>void,
  level:(value:number)=>void,playback:()=>void}
type Session=Omit<Extract<AudioRequest,{mode:'realtime'}>,'sdp'>
export async function connectVoice(config:Session,stream:MediaStream,player:HTMLAudioElement,signal:AbortSignal,
  connected:(finish?:()=>void)=>void,ended:(failure:boolean)=>void,transcript:(text:string,replace?:boolean)=>void,
  save:(update:SessionUpdate)=>void,charge:(expense:Expense)=>void,ui?:Interaction) {
  signal.throwIfAborted()
  const pc=new RTCPeerConnection()
  const channel=pc.createDataChannel('oai-events')
  const dictation=config.model==='gpt-live-transcribe'
  let finishing=false
  const pendingInputs=new Set<string>()
  const pendingResponses=new Set<string>()
  const live=config.model.startsWith('gpt-live-1.')
  const journal=voiceJournal(config.model)
  const seen=new Set<string>()
  let opened=false,started=0,dirty=false,lastSeed='',finalized=false
  let pending:ReturnType<typeof setTimeout>|undefined
  const flush=()=>{
    clearTimeout(pending);pending=undefined
    if(dictation || !dirty && !(live && signal.aborted && started))return
    dirty=false
    const update=journal.snapshot(started?(performance.now()-started)/1000:undefined)
    if(live && !finalized)for(const e of update.expenses)if(e.usage?.media)e.usage.media.partial=true
    if(update.turns.length||update.expenses.length)save(update)
    if(!signal.aborted)transcript(update.turns.flatMap(row=>[
      row.prompt.text && t('Você','You','Tú')+' · '+row.prompt.text,
      row.answer.text && t('IA','AI','IA')+' · '+row.answer.text
    ].filter(Boolean)).join('\n'),true)
  }
  let bridge:ReturnType<typeof toolSession>|undefined
  let meter:ReturnType<typeof setTimeout>|undefined
  let phase:Phase='listen',quiet=0
  function activity(next:Phase){phase=next;ui?.phase(next)}
  async function sample(){
    if(!ui||finishing||signal.aborted)return
    try{
      const stats=await pc.getStats()
      let level=0
      stats.forEach(row=>{
        if(row.type===(phase==='speak'?'inbound-rtp':'media-source') && typeof row.audioLevel==='number')
          level=Math.max(level,row.audioLevel)
      })
      // Live lacks Realtime's output_audio_buffer.stopped event.
      if(live && phase==='speak'){
        quiet=level<.005?quiet+1:0
        if(quiet>=9){activity('listen');quiet=0}
      }
      if(!signal.aborted&&!finishing)ui.level(Math.min(1,Math.sqrt(level)*1.6))
    }catch{return} // Animation still uses the session events if stats are unavailable.
    if(!signal.aborted&&!finishing)meter=setTimeout(sample,120)
  }
  let timeout=setTimeout(()=>ended(true),45000)
  signal.addEventListener('abort',()=>{
    clearTimeout(timeout);clearTimeout(meter)
    try{
      flush()
      if(channel.readyState==='open' && live && !finishing)channel.send('{"type":"session.close"}')
    }finally{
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
    activity('listen');void sample()
    started=performance.now()
    tracks.forEach(track=>track.enabled=true)
    const finish=live?()=>{
      if(finishing||signal.aborted)return
      finishing=true
      tracks.forEach(track=>track.stop())
      if(channel.readyState!=='open'){ended(true);return}
      channel.send('{"type":"session.close"}')
      timeout=setTimeout(()=>ended(true),15000)
    }:dictation?()=>{
      if(signal.aborted||finishing)return
      finishing=true
      stream.getAudioTracks().forEach(track=>track.enabled=false)
      if(channel.readyState!=='open'){ended(true);return}
      channel.send('{"type":"input_audio_buffer.commit"}')
      timeout=setTimeout(()=>ended(true),10000)
    }:()=>{
      if(finishing||signal.aborted)return
      finishing=true
      tracks.forEach(track=>track.stop())
      player.pause()
      // Already committed speech can complete after playback stops.
      if(!pendingInputs.size && !pendingResponses.size)ended(false)
      else timeout=setTimeout(()=>ended(true),4000)
    }
    connected(()=>{bridge?.cancel();finish()})
  }
  channel.onopen=()=>{
    if(signal.aborted)return
    if(live || dictation || !config.history?.length){listen();return}
    const queue=config.history.flatMap(m=>{
      const parts=[]
      let text=m.text
      while(text){
        let end=Math.min(text.length,10000)
        if(end<text.length && /[\ud800-\udbff]/.test(text[end-1]))end--
        parts.push({...m,text:text.slice(0,end)})
        text=text.slice(end)
      }
      return parts
    })
    channel.bufferedAmountLowThreshold=65536
    let index=0
    const pump=()=>{
      try{
        while(index<queue.length && channel.bufferedAmount<131072 && channel.readyState==='open'){
          const item={...inputPart(queue[index++]),id:'hist'+index}
          if(index===queue.length)lastSeed=item.id
          channel.send(JSON.stringify({type:'conversation.item.create',item}))
        }
      }catch{ended(true)}
    }
    channel.onbufferedamountlow=pump
    pump()
  }
  channel.onclose=()=>{if(!signal.aborted)ended(!opened)}
  channel.onerror=()=>{if(!signal.aborted)ended(true)}
  channel.onmessage=e=>{
    if(signal.aborted)return
    let event
    try{event=JSON.parse(e.data)}catch{return}
    if(!isRecord(event))return
    if(typeof event.event_id==='string'){
      if(seen.has(event.event_id))return
      seen.add(event.event_id)
    }
    if(event.type==='error'){ended(true);return}
    if(lastSeed && isRecord(event.item) && event.item.id===lastSeed &&
      ['conversation.item.added','conversation.item.created','conversation.item.done'].includes(String(event.type))){
      lastSeed='';listen();return
    }
    if(dictation){
      if(event.type==='conversation.item.input_audio_transcription.delta' && typeof event.delta==='string')transcript(event.delta)
      if(event.type==='conversation.item.input_audio_transcription.failed')ended(true)
      if(event.type==='conversation.item.input_audio_transcription.completed' && typeof event.transcript==='string'){
        const usage=measured('audio',event.usage)
        charge({model:config.model,usage:usage?.media?.seconds!==undefined?usage:timed((performance.now()-started)/1000,true),finishedAt:Date.now()})
        transcript(event.transcript,true)
        ended(false)
      }
      return
    }
    if(typeof event.item_id==='string'){
      if(event.type==='input_audio_buffer.committed')pendingInputs.add(event.item_id)
      if(event.type==='conversation.item.input_audio_transcription.completed'||event.type==='conversation.item.input_audio_transcription.failed')pendingInputs.delete(event.item_id)
    }
    if(isRecord(event.response) && typeof event.response.id==='string'){
      if(event.type==='response.created')pendingResponses.add(event.response.id)
      if(event.type==='response.done')pendingResponses.delete(event.response.id)
    }
    if(event.type==='session.closed' && isRecord(event.usage))finalized=true
    if(!finishing){
      switch(event.type){
        case 'input_audio_buffer.speech_started':case 'session.input_transcript.delta':activity('hear');break
        case 'input_audio_buffer.committed':case 'response.created':activity('think');break
        case 'output_audio_buffer.started':case 'session.output_transcript.delta':
        case 'response.output_audio_transcript.delta':quiet=0;activity('speak');break
        case 'output_audio_buffer.stopped':case 'output_audio_buffer.cleared':activity('listen');break
        case 'response.done':if(phase==='think')activity('listen')
      }
      void bridge?.ingest(event).catch(()=>{if(!signal.aborted&&!finishing)ended(true)})
    }
    if(journal.ingest(event)){
      dirty=true
      if(String(event.type).endsWith('.delta'))pending??=setTimeout(flush,550)
      else flush()
    }
    if(event.type==='session.closed'||finishing&&!live&&!pendingInputs.size&&!pendingResponses.size)ended(false)
  }
  pc.ontrack=e=>{
    if(signal.aborted)return
    player.srcObject=e.streams[0]??new MediaStream([e.track])
    void player.play().catch(()=>{if(!signal.aborted)ui?.playback()})
  }
  stream.getAudioTracks().forEach(track=>{
    pc.addTrack(track,stream)
    track.onended=()=>{if(!signal.aborted&&!finishing)ended(true)}
  })
  if(ui&&!dictation){
    const record=(event:import('./voiceTools.ts').ToolEvent)=>{
      journal.record(event)
      dirty=true
      pending??=setTimeout(flush,120)
    }
    const tools=await prepareTools(ui.suffix,ui.settings,signal,charge,record)
    signal.throwIfAborted()
    if(tools.enabled.size){
      config={...config,tools:Array.from(tools.enabled.values(),a=>a.spec)}
      bridge=toolSession(tools,{signal,live,status:ui.tool,record,charge,
        maxBytes:()=>Math.min(262144,pc.sctp?.maxMessageSize||65536),
        send:event=>{
          if(finishing||signal.aborted)return
          if(channel.readyState!=='open')throw Error('channel')
          channel.send(JSON.stringify(event))
        }})
    }
  }
  const offer=await pc.createOffer()
  await pc.setLocalDescription(offer)
  signal.throwIfAborted()
  const result=await requestAudio({...config,history:live?config.history:undefined,sdp:offer.sdp!},signal)
  signal.throwIfAborted()
  if(!('sdp' in result))throw Error('SDP')
  await pc.setRemoteDescription({type:'answer',sdp:result.sdp})
}
