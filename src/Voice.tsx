import {useEffect,useRef,useState} from 'react'
import {AudioLines,Mic,MicOff,Square,Paperclip,Download} from 'lucide-react'
import {audioMode,speechModels,voices,fileVoices,maxRecording,extensions,type AudioMode} from '../shared/audio.ts'
import {PublicError} from '../server/transport.ts'
import {catalogModel} from '../shared/models.ts'
import {voiceSeed,type SessionUpdate} from './voiceHistory.ts'
import {timed,type Expense} from '../shared/media.ts'
import {number,type Conversation} from './chat.ts'
import {Dialog} from './common.tsx'
import {t} from './i18n.ts'
import {connectVoice,microphone,requestAudio} from './voice.ts'
import './voice.css'

type Status='idle'|'waiting'|'recording'|'talking'|'processing'
type Props={chat:Conversation,suffix:string,save:(update:SessionUpdate)=>void,charge:(expense:Expense)=>void,initialFile?:File,initial?:string,ready:boolean,close:()=>void,keys:()=>void,insert:(text:string)=>void}
function toBase64(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(file)
  })
}
async function audioDuration(mp3:string,signal:AbortSignal){
  const player=new Audio()
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(mp3),c=>c.charCodeAt(0))],{type:'audio/mpeg'}))
  try{
    return await new Promise<number>(resolve=>{
      const finish=()=>{clearTimeout(timer);resolve(Number.isFinite(player.duration)?player.duration:0)}
      const timer=setTimeout(finish,4000)
      signal.addEventListener('abort',finish,{once:true})
      player.onloadedmetadata=finish;player.onerror=finish;player.src=url
    })
  }finally{player.removeAttribute('src');URL.revokeObjectURL(url)}
}
function useTrack(file?:Blob){
  const [url,set]=useState('')
  useEffect(()=>{
    if(!file){set('');return}
    const next=URL.createObjectURL(file)
    set(next)
    return ()=>URL.revokeObjectURL(next)
  },[file])
  return url
}
export default function Voice({chat,suffix,save,charge,initial,initialFile,ready,close,keys,insert}:Props){
  const [mode,choose]=useState<AudioMode>(audioMode(initial??'')??'realtime')
  const [model,select]=useState(initial??speechModels[mode][0])
  const [voice,speak]=useState(mode==='speech'?'alloy':'marin')
  const [speed,pace]=useState(1)
  const [status,state]=useState<Status>('idle')
  const [error,fail]=useState('')
  const [file,attach]=useState<File|undefined>(initialFile)
  const [output,show]=useState('')
  const [mp3,play]=useState<Blob>()
  const [notice,notify]=useState('')
  const [muted,mute]=useState(false)
  const [prompts,write]=useState({realtime:'',speech:'',analyze:'',transcribe:''})
  const text=prompts[mode]
  const finishSession=useRef<(()=>void)|undefined>(undefined)
  const dictation=model==='gpt-live-transcribe'
  const recording=useRef<MediaRecorder|null>(null)
  const operation=useRef<AbortController|null>(null)
  const stream=useRef<MediaStream|null>(null)
  const player=useRef<HTMLAudioElement>(null)
  const captions=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    const el=captions.current
    if(el && status==='talking')el.scrollTop=el.scrollHeight
  },[output,status])
  const picker=useRef<HTMLInputElement>(null)
  const inputTrack=useRef<HTMLAudioElement>(null)
  const inputUrl=useTrack(file),outputUrl=useTrack(mp3)
  const busy=status!=='idle',talk=mode==='realtime',speech=mode==='speech',live=model.startsWith('gpt-live-')
  const types=extensions(model)
  const ext=file?.name.split('.').pop()?.toLowerCase()??''
  const invalid=!!file && (!types.includes(ext)||!file.size||file.size>maxRecording)
  const labels={realtime:t('Ao vivo','Live','En vivo'),transcribe:t('Transcrever','Transcribe','Transcribir'),
    analyze:t('Analisar','Analyze','Analizar'),speech:t('Gerar fala','Speech','Generar voz')}
  const statuses={idle:'',waiting:t('Conectando…','Connecting…','Conectando…'),recording:t('Gravando','Recording','Grabando'),
    talking:muted?t('Microfone desligado','Muted','Micrófono apagado'):t('Em conversa','Connected','En conversación'),processing:t('Processando…','Processing…','Procesando…')}
  const limit=live?128000:catalogModel('openai',model).context
  function stop(){
    operation.current?.abort()
    operation.current=null
    finishSession.current=undefined
    recording.current=null
    stream.current=null
    mute(false);state('idle')
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden && stream.current)stop()}
    const leave=()=>stop()
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',leave)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',leave)
      operation.current?.abort()
    }
  },[])
  function pick(file:File){
    fail('')
    if(!file.size || file.size>maxRecording){attach(undefined);show('');fail(t('Selecione um áudio de até 25 MB.','Choose audio up to 25 MB.','Selecciona audio de hasta 25 MB.'));return}
    attach(file);show('')
  }
  async function run(record=false){
    if(operation.current)return
    const controller=new AbortController()
    const {signal}=controller
    operation.current=controller
    fail('');state(record||talk?'waiting':'processing')
    const interrupted=t('A conexão de áudio foi interrompida.','Audio connection interrupted.','Se interrumpió la conexión de audio.')
    try{
      if(talk||record){
        notify('')
        let seed:ReturnType<typeof voiceSeed>|undefined
        if(talk&&!dictation){
          seed=voiceSeed(chat,limit,live,text)
          const s=chat.settings
          if(s.vcs?.automatic && s.vcs.retrieve && seed.remaining>0){
            const query=[text,chat.turns.at(-1)?.prompt.text,s.vcs.name].filter(Boolean).join(' ')
            const found=await (await import('./automation.ts')).references(suffix,s,query,signal,seed.remaining)
            signal.throwIfAborted()
            seed=voiceSeed(chat,limit,live,text,found.files)
            notify(seed.included+t(' referências de texto do VCS',' VCS text references',' referencias de texto del VCS'))
          }
          if(seed.clipped)notify(old=>[old,t('Anexo grande fora do contexto de voz','Large attachment excluded','Adjunto grande excluido')].filter(Boolean).join(' · '))
          const omitted=seed.omitted
          if(omitted)notify(old=>[old,omitted+t(' turnos fora da janela de voz',' turns outside voice context',' turnos fuera del contexto de voz')].filter(Boolean).join(' · '))
          if(document.hidden){stop();return}
        }
        const local=await microphone(signal)
        signal.throwIfAborted()
        if(document.hidden){stop();return}
        stream.current=local
        if(talk){
          show('')
          await connectVoice({mode:'realtime',model,voice,instructions:seed?.instructions??'',history:seed?.history},local,player.current!,signal,
            finish=>{finishSession.current=finish;state('talking')},failed=>{if(!signal.aborted){stop();if(failed)fail(interrupted)}},(part,replace)=>show(prev=>replace?part:prev+part),save,charge)
        }else{
          const mime=['audio/webm','audio/mp4','audio/ogg'].find(type=>MediaRecorder.isTypeSupported(type))
          if(!mime)throw new PublicError(t('Use um arquivo de áudio neste navegador.','Use an audio file in this browser.','Usa un archivo de audio en este navegador.'))
          const rec=new MediaRecorder(local,{mimeType:mime})
          const chunks:Blob[]=[]
          let size=0
          rec.ondataavailable=e=>{
            if(signal.aborted)return
            chunks.push(e.data);size+=e.data.size
            if(size>=maxRecording-250000 && rec.state==='recording')rec.stop()
          }
          rec.onerror=()=>{if(!signal.aborted){stop();fail(interrupted)}}
          rec.onstop=()=>{
            if(signal.aborted)return
            pick(new File(chunks,'Lume.'+(mime==='audio/mp4'?'m4a':mime.split('/')[1]),{type:mime}));stop()
          }
          signal.addEventListener('abort',()=>{if(rec.state==='recording')rec.stop()},{once:true})
          recording.current=rec
          rec.start(1000);state('recording')
        }
        return
      }
      if(!speech && (!file || invalid)){stop();return}
      if(speech)play(undefined)
      else show('')
      const request=speech?{mode:'speech' as const,model,text,voice,speed}:
        {mode,model,text,ext,data:await toBase64(file!)}
      signal.throwIfAborted()
      const result=await requestAudio(request,signal)
      signal.throwIfAborted()
      let usage=result.usage
      if('mp3' in result){
        if(model.startsWith('tts-1')){
          usage=timed(0)
          usage.media!.characters=Array.from(text).length
        }else{
          const duration=await audioDuration(result.mp3,signal)
          if(signal.aborted)return
          if(duration)usage=timed(duration,true)
        }
      }else if(!usage && mode==='transcribe'){
        const seconds=inputTrack.current?.duration
        if(seconds && Number.isFinite(seconds))usage=timed(seconds,true)
      }
      charge({model,usage,finishedAt:Date.now()})
      if('mp3' in result)play(new Blob([Uint8Array.from(atob(result.mp3),c=>c.charCodeAt(0))],{type:'audio/mpeg'}))
      else if('text' in result)show(result.text)
      stop()
    }catch(e){
      if(signal.aborted)return
      stop()
      fail(e instanceof PublicError?e.message:e instanceof DOMException && e.name==='NotAllowedError'?
        t('Permita o acesso ao microfone.','Allow microphone access.','Permite el acceso al micrófono.'):
        t('Falha de áudio. Confira conexão, formato e acesso ao modelo.','Audio failed. Check connection, format and model access.','Error de audio. Revisa conexión, formato y acceso al modelo.'))
    }
  }
  return <Dialog className={'workshop voice'+(talk&&busy?' in-call':'')} heading={t('Áudio e voz','Audio & voice','Audio y voz')} close={()=>{stop();close()}}>
    {!(talk&&busy) && <><div className="work-tabs voice-tabs">{(Object.keys(labels) as AudioMode[]).map(key=><button key={key} disabled={busy} aria-pressed={mode===key}
      onClick={()=>{if(mode===key)return;notify('');choose(key);select(speechModels[key][0]);speak(key==='speech'?'alloy':'marin');fail('');show('');play(undefined)}}>{labels[key]}</button>)}</div>
    <div className="duo">
      <label className="field">{t('Modelo','Model','Modelo')} · OpenAI<select value={model} disabled={busy} onChange={e=>{notify('');select(e.target.value);fail('');show('');play(undefined)}}>
        {[...new Set([...speechModels[mode],model])].map(m=><option key={m}>{m}</option>)}
      </select></label>
      {(speech||talk&&!live) && <label className="field">{t('Voz','Voice','Voz')}<select value={voice} disabled={busy} onChange={e=>speak(e.target.value)}>{(speech?fileVoices:voices).map(v=><option key={v}>{v}</option>)}</select></label>}
    </div></>}
    {talk && <>
      <div className="voice-stage" data-live={status==='talking'&&!muted}><AudioLines size={38}/><small>{dictation?t('Ditado ao vivo · WebRTC','Live dictation · WebRTC','Dictado en vivo · WebRTC'):number(limit)+' tokens · WebRTC'}</small></div>
      <audio ref={player} autoPlay controls hidden={dictation||status!=='talking'}/>
      {!dictation && !busy && <div className="voice-scope"><strong>{chat.settings.vcs?.name??t('Conversa atual','Current chat','Chat actual')}</strong>
        <small>{t('A OpenAI recebe o histórico em texto e as instruções deste chat. As falas voltam como mensagens.','OpenAI receives chat text and instructions. Transcripts become messages.','OpenAI recibe el historial de texto y las instrucciones. Las transcripciones vuelven como mensajes.')}</small>
        {chat.settings.vcs?.automatic && chat.settings.vcs.retrieve && <small>{t('Inclui trechos de texto dos documentos automáticos.','Includes automatic document excerpts.','Incluye extractos automáticos de documentos.')}</small>}
        {chat.temporary && <small>{t('Conversa temporária.','Temporary chat.','Chat temporal.')}</small>}
        {notice && <small role="status">{notice}</small>}</div>}
      {busy && notice && <small role="status">{notice}</small>}
      <small>{t('O microfone transmite à OpenAI até você parar ou sair da tela.','Audio goes to OpenAI until you stop or leave this screen.','El micrófono transmite a OpenAI hasta que termines o salgas de la pantalla.')}</small>
    </>}
    {!talk&&!speech && <>
      <small>{t('A gravação fica neste aparelho até você enviar.','Recordings stay on this device until you submit.','La grabación permanece en el dispositivo hasta que la envíes.')}</small>
      <input hidden ref={picker} type="file" accept={types.map(x=>'.'+x).join(',')} onChange={e=>{const item=e.target.files?.[0];if(item)pick(item);e.target.value=''}}/>
      <div className="row">
        <button disabled={busy} onClick={()=>picker.current?.click()}><Paperclip size={17}/>{file?.name??t('Abrir áudio','Open audio','Abrir audio')}</button>
        {(mode==='transcribe'||model.startsWith('gpt-6.3-astra')) && !busy && <button onClick={()=>void run(true)}><Mic size={16}/>{t('Gravar','Record','Grabar')}</button>}
      </div>
      <small role={invalid?'alert':undefined}>{types.join(' · ')} · 25 MB{model.startsWith('gpt-6.3-astra')?' · 20 min':''}</small>
      {inputUrl && <audio ref={inputTrack} controls src={inputUrl}/>}
    </>}
    {!(talk&&busy) && mode!=='transcribe' && !dictation && <label className="field">{talk?t('Instruções opcionais','Optional instructions','Instrucciones opcionales'):speech?t('Texto para narrar','Text to speak','Texto para narrar'):t('Pergunta sobre o áudio','Question about audio','Pregunta sobre el audio')}
      <textarea rows={talk?2:4} disabled={busy} maxLength={speech?4096:undefined} value={text} onChange={e=>write({...prompts,[mode]:e.target.value})}/></label>}
    {speech && <label className="field">{t('Velocidade','Speed','Velocidad')} · {speed}×<input type="range" min=".25" max="4" step=".05" disabled={busy} value={speed} onChange={e=>pace(e.target.valueAsNumber)}/></label>}
    <small>{t('Uso cobrado pela OpenAI.','Billed by OpenAI.','Uso facturado por OpenAI.')} {(talk||speech) && !dictation && t('Voz gerada por IA.','AI-generated voice.','Voz generada por IA.')} {live && !dictation && t('A inicialização pode cobrar 15 s.','Startup may bill 15 seconds.','El inicio puede facturar 15 s.')}</small>
    {speech && <small>{t('Modelos de fala antigos. A OpenAI prevê encerrar estes modelos em 06/01/2027.','Legacy speech models. OpenAI plans to retire them on January 6, 2027.','Modelos de voz antiguos. OpenAI prevé retirarlos el 06/01/2027.')}</small>}
    {error && <small role="alert">{error}</small>}
    {busy?<div className="row"><span className="space" role="status">{statuses[status]}</span>
      {status==='talking' && <button aria-pressed={muted} onClick={()=>{stream.current?.getAudioTracks().forEach(track=>track.enabled=muted);mute(!muted)}}>
        {muted?<Mic size={16}/>:<MicOff size={16}/>}{muted?t('Ativar','Unmute','Activar'):t('Silenciar','Mute','Silenciar')}</button>}
      <button className="primary" onClick={()=>{if(recording.current?.state==='recording')recording.current.stop();else if(status==='talking' && finishSession.current){state('processing');finishSession.current()}else stop()}}><Square size={14}/>{t('Parar','Stop','Parar')}</button>
    </div>:!ready?<button className="primary" onClick={keys}>{t('Configurar chave OpenAI','Set OpenAI key','Configurar clave OpenAI')}</button>:
      <button className="primary" disabled={speech?!text.trim():!talk&&(!file||invalid||mode==='analyze'&&!text.trim())} onClick={()=>void run()}>
        {dictation?t('Iniciar ditado','Start dictation','Iniciar dictado'):talk?t('Iniciar conversa','Start conversation','Iniciar conversación'):mode==='analyze'?t('Analisar áudio','Analyze audio','Analizar audio'):mode==='transcribe'?t('Transcrever áudio','Transcribe audio','Transcribir audio'):t('Gerar MP3','Generate MP3','Generar MP3')}</button>}
    {outputUrl && speech && <><audio controls src={outputUrl}/><a href={outputUrl} download="Lume.mp3"><Download size={16}/> MP3</a></>}
    {output && <><textarea ref={captions} aria-label={t('Resultado','Result','Resultado')} rows={5} readOnly={busy||talk&&!dictation} value={output} onChange={e=>show(e.target.value)}/>
      {(!talk||dictation) && <button disabled={busy} onClick={()=>insert(output)}>{t('Adicionar ao rascunho','Add to draft','Añadir al borrador')}</button>}</>}
  </Dialog>
}
