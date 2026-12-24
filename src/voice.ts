import {type AudioRequest,type AudioResult} from '../shared/audio.ts'
import {isRecord,PublicError} from '../server/transport.ts'
import {pages} from './chat.ts'
import {t} from './i18n.ts'

export async function requestAudio(request:AudioRequest,signal:AbortSignal):Promise<AudioResult>{
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(request.mode==='realtime'?30000:600000)])
  if(pages)return (await import('./direct.ts')).directAudio(request,bounded)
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

type Session=Omit<Extract<AudioRequest,{mode:'realtime'}>,'sdp'>
export async function connectVoice(config:Session,stream:MediaStream,player:HTMLAudioElement,signal:AbortSignal,
  connected:(finish?:()=>void)=>void,ended:(failure:boolean)=>void,transcript:(text:string,replace?:boolean)=>void) {
  signal.throwIfAborted()
  const pc=new RTCPeerConnection()
  const channel=pc.createDataChannel('oai-events')
  const dictation=config.model==='gpt-live-transcribe'
  let finishing=false
  let last='',opened=false
  let timeout=setTimeout(()=>ended(true),45000)
  signal.addEventListener('abort',()=>{
    clearTimeout(timeout)
    try{
      if(channel.readyState==='open' && config.model.startsWith('gpt-live-1.'))channel.send('{"type":"session.close"}')
    }finally{
      pc.close()
      player.srcObject=null
    }
  },{once:true})
  pc.onconnectionstatechange=()=>{
    if(!signal.aborted && ['failed','closed','disconnected'].includes(pc.connectionState))ended(true)
  }
  channel.onopen=()=>{
    if(signal.aborted)return
    clearTimeout(timeout)
    opened=true
    connected(dictation?()=>{
      if(signal.aborted||finishing)return
      finishing=true
      stream.getAudioTracks().forEach(track=>track.enabled=false)
      if(channel.readyState!=='open'){ended(true);return}
      channel.send('{"type":"input_audio_buffer.commit"}')
      timeout=setTimeout(()=>ended(true),10000)
    }:undefined)
  }
  channel.onclose=()=>{if(!signal.aborted)ended(!opened)}
  channel.onerror=()=>{if(!signal.aborted)ended(true)}
  channel.onmessage=e=>{
    if(signal.aborted)return
    let event
    try{event=JSON.parse(e.data)}catch{return}
    if(!isRecord(event))return
    if(event.type==='error'||event.type==='session.closed'){ended(event.type==='error');return}
    if(dictation){
      if(event.type==='conversation.item.input_audio_transcription.delta' && typeof event.delta==='string')transcript(event.delta)
      if(event.type==='conversation.item.input_audio_transcription.failed')ended(true)
      if(event.type==='conversation.item.input_audio_transcription.completed' && typeof event.transcript==='string'){
        transcript(event.transcript,true)
        ended(false)
      }
      return
    }
    const line=caption(event)
    if(!line)return
    const label=line.speaker==='user'?t('Você','You','Tú'):t('IA','AI','IA')
    transcript((last===line.speaker && line.fragment?'':(last?'\n':'')+label+' · ')+line.text)
    last=line.speaker
  }
  pc.ontrack=e=>{
    if(signal.aborted)return
    player.srcObject=e.streams[0]??new MediaStream([e.track])
    void player.play().catch(()=>{ /* Native player controls allow manual playback. */ })
  }
  stream.getAudioTracks().forEach(track=>{
    pc.addTrack(track,stream)
    track.onended=()=>{if(!signal.aborted)ended(true)}
  })
  const offer=await pc.createOffer()
  await pc.setLocalDescription(offer)
  signal.throwIfAborted()
  const result=await requestAudio({...config,sdp:offer.sdp!},signal)
  signal.throwIfAborted()
  if(!('sdp' in result))throw Error('SDP')
  await pc.setRemoteDescription({type:'answer',sdp:result.sdp})
}
