import {TextArea} from '../ui/PanelGrip.tsx'
import {decodeBase64} from '../platform/base64.ts'
import {useEffect,useRef,useState} from 'react'
import {Captions,Globe,CodeXml,SlidersHorizontal,BookOpen,Mic,MicOff,Square,Paperclip,Download} from 'lucide-react'
import {audioMode,speechModels,voices,fileVoices,maxRecording,extensions,type AudioMode} from '../../shared/audio.ts'
import {PublicError} from '../../server/transport.ts'
import {catalogModel} from '../../shared/models.ts'
import {voiceSeed,type SessionUpdate} from './voiceHistory.ts'
import {timed,type Expense} from '../../shared/media.ts'
import type {Conversation} from '../chat/chat.ts'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {type Phase,connectVoice,microphone,requestAudio} from './voice.ts'
import './voice.css'

type Status='idle'|'waiting'|'recording'|'talking'|'processing'
type Props={animate?:()=>void,chat:Conversation,suffix:string,save:(update:SessionUpdate)=>void,charge:(expense:Expense)=>void,initialFile?:File,initial?:string,ready:boolean,close:()=>void,keys:()=>void,insert:(text:string)=>void}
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
  const url=URL.createObjectURL(new Blob([decodeBase64(mp3)],{type:'audio/mpeg'}))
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
export default function Voice({animate,chat,suffix,save,charge,initial,initialFile,ready,close,keys,insert}:Props){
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
  const [web,setWeb]=useState(chat.settings.web)
  const [code,setCode]=useState(chat.settings.code)
  const [vcs,setVcs]=useState(!!chat.settings.vcs)
  const [options,expand]=useState(false)
  const [subtitles,display]=useState(false)
  const [fallback,controls]=useState(false)
  const [phase,activity]=useState<Phase>('listen')
  const [tool,progress]=useState('')
  const orb=useRef<HTMLDivElement>(null)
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
  },[output,status,subtitles])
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
  const phases={listen:t('Ouvindo','Listening','Escuchando'),hear:t('Estou ouvindo','Listening to you','Te escucho'),
    think:t('Pensando…','Thinking…','Pensando…'),speak:t('Respondendo','Speaking','Respondiendo')}
  const current=tool?'tool':muted&&phase!=='speak'?'muted':phase
  const statusLine=status==='talking'?tool||(current==='muted'?statuses.talking:phases[phase]):statuses[status]
  function stop(){
    operation.current?.abort()
    operation.current=null
    finishSession.current=undefined
    recording.current=null
    stream.current=null
    mute(false);state('idle');activity('listen');progress('');controls(false);orb.current?.style.removeProperty('--level')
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
    expand(false);fail('');state(record||talk?'waiting':'processing')
    const interrupted=t('A conexão de áudio foi interrompida.','Audio connection interrupted.','Se interrumpió la conexión de audio.')
    try{
      if(talk||record){
        notify('')
        const s={...chat.settings,provider:'openai' as const,model,web,code,vcs:vcs?chat.settings.vcs:undefined}
        let seed:ReturnType<typeof voiceSeed>|undefined
        if(talk&&!dictation){
          seed=voiceSeed(chat,limit,live,text)
          if(s.vcs?.automatic && s.vcs.retrieve && seed.remaining>0){
            const query=[text,chat.turns.at(-1)?.prompt.text,s.vcs.name].filter(Boolean).join(' ')
            const found=await (await import('../vcs/automation.ts')).references(suffix,s,query,signal,seed.remaining,undefined,undefined,undefined,false)
            signal.throwIfAborted()
            seed=voiceSeed(chat,limit,live,text,found.files)
            if(seed.included)notify(seed.included+t(' referências de texto do VCS',' VCS text references',' referencias de texto del VCS'))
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
            finish=>{finishSession.current=finish;state('talking')},failed=>{if(!signal.aborted){stop();if(failed)fail(interrupted)}},(part,replace)=>show(prev=>replace?part:prev+part),save,charge,{
              settings:s,suffix,phase:activity,tool:progress,playback:()=>controls(true),
              level:value=>orb.current?.style.setProperty('--level',String(value))})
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
      if('mp3' in result)play(new Blob([decodeBase64(result.mp3)],{type:'audio/mpeg'}))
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
  const models=<div className="duo">
      <label className="field">{t('Modelo','Model','Modelo')} · OpenAI<select value={model} disabled={busy} onChange={e=>{notify('');select(e.target.value);fail('');show('');play(undefined)}}>
        {[...new Set([...speechModels[mode],model])].map(m=><option key={m}>{m}</option>)}
      </select></label>
      {(speech||talk&&!live) && <label className="field">{t('Voz','Voice','Voz')}<select value={voice} disabled={busy} onChange={e=>speak(e.target.value)}>{(speech?fileVoices:voices).map(v=><option key={v}>{v}</option>)}</select></label>}
    </div>
  const instructions=<label className="field">{talk?t('Instruções opcionais','Optional instructions','Instrucciones opcionales'):speech?t('Texto para narrar','Text to speak','Texto para narrar'):t('Pergunta sobre o áudio','Question about audio','Pregunta sobre el audio')}
      <TextArea slot="Voice1" rows={talk?2:4} disabled={busy} maxLength={speech?4096:undefined} value={text} onChange={e=>write({...prompts,[mode]:e.target.value})}/></label>
  return <Dialog className={'workshop voice'+(talk?' voice-live':'')+(talk&&busy?' in-call':'')} heading={t('Áudio e voz','Audio & voice','Audio y voz')} close={()=>{stop();close()}}>
    {!(talk&&busy) && <><div className="work-tabs voice-tabs">{(Object.keys(labels) as AudioMode[]).map(key=><button key={key} disabled={busy} aria-pressed={mode===key}
      onClick={()=>{if(mode===key)return;expand(false);notify('');choose(key);select(speechModels[key][0]);speak(key==='speech'?'alloy':'marin');fail('');show('');play(undefined)}}>{labels[key]}</button>)}</div>
    {!talk && models}</>}
    {talk && <>
      <div className="voice-stage" data-phase={busy?status==='talking'?current:status:'idle'}>
        <div className="voice-orb" ref={orb} aria-hidden="true"><i/><i/><i/></div>
        {!busy && animate && <button className="wave-play" onClick={animate}>{t('Ativar animações','Enable animations','Activar animaciones')}</button>}
        <strong role="status">{busy?statusLine:dictation?labels.transcribe:vcs&&chat.settings.vcs?chat.settings.vcs.name:t('Conversa atual','Current chat','Chat actual')}</strong>
        {!busy && <button className="voice-adjust" aria-expanded={options} onClick={()=>expand(!options)}>
          <SlidersHorizontal size={15}/>{model}{!live && ' · '+voice}</button>}
      </div>
      <audio ref={player} autoPlay controls={fallback} hidden={!fallback||dictation||status!=='talking'}/>
      {!busy && !dictation && <div className="voice-chips">
        <button aria-pressed={web} onClick={()=>setWeb(!web)}><Globe size={16}/>Web</button>
        <button aria-pressed={code} onClick={()=>setCode(!code)}><CodeXml size={17}/>{t('Código','Code','Código')}</button>
        {chat.settings.vcs && <button aria-pressed={vcs} onClick={()=>setVcs(!vcs)}><BookOpen size={16}/>{t('Recursos VCS','VCS tools','Recursos VCS')}</button>}
      </div>}
      {!busy && options && <div className="voice-settings">
        {models}
        {!dictation && instructions}
        {vcs && <small>{t('Para pedir imagens e páginas durante a chamada, ative Consulta automática e Aprofundar consulta na Oficina.','For images and pages, enable Automatic lookup and Deeper search in Workshop.','Para imágenes y páginas, activa Consulta automática y Profundizar en el Taller.')}</small>}
        <small>{limit.toLocaleString()} tokens · WebRTC</small>
      </div>}
      {!busy && !dictation && <div className="voice-scope">
        <small>{t('A OpenAI recebe áudio, histórico em texto e instruções. As falas voltam ao chat.','OpenAI receives audio, chat text and instructions. Transcripts return to chat.','OpenAI recibe audio, texto e instrucciones. Las transcripciones vuelven al chat.')}</small>
        {vcs && chat.settings.vcs && <small>{t('Usa as permissões da Oficina para arquivos, imagens, Skills, plugins e MCP. O MCP recebe os argumentos da consulta.','Workshop permissions apply to files, images, Skills, plugins and MCP. MCP receives query arguments.','Se aplican permisos del Taller a archivos, imágenes, Skills, plugins y MCP. MCP recibe los argumentos.')}</small>}
        {(web||code) && <small>{t('Web e código usam GPT-5.4 mini com cobrança adicional.','Web and code use GPT-5.4 mini at extra cost.','Web y código usan GPT-5.4 mini con coste adicional.')}</small>}
        {live && (web||code||vcs) && <small>{t('Ferramentas via GPT-6 Luna.','Tools via GPT-6 Luna.','Herramientas con GPT-6 Luna.')}</small>}
        {chat.temporary && <small>{t('Conversa temporária.','Temporary chat.','Chat temporal.')}</small>}
      </div>}
      {notice && <small className="voice-note">{notice}</small>}
      {!busy && dictation && <small>{t('O microfone transmite à OpenAI até você parar ou sair da tela.','Audio goes to OpenAI until you stop or leave this screen.','El micrófono transmite a OpenAI hasta que termines o salgas de la pantalla.')}</small>}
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
    {!talk && mode!=='transcribe' && instructions}
    {speech && <label className="field">{t('Velocidade','Speed','Velocidad')} · {speed}×<input type="range" min=".25" max="4" step=".05" disabled={busy} value={speed} onChange={e=>pace(e.target.valueAsNumber)}/></label>}
    {!(talk&&busy) && <small className="voice-note">{t('Uso cobrado pela OpenAI.','Billed by OpenAI.','Uso facturado por OpenAI.')} {(talk||speech) && !dictation && t('Voz gerada por IA.','AI-generated voice.','Voz generada por IA.')} {live && !dictation && t('A inicialização pode cobrar 15 s.','Startup may bill 15 seconds.','El inicio puede facturar 15 s.')}</small>}
    {speech && <small>{t('Modelos de fala antigos. A OpenAI prevê encerrar estes modelos em 06/01/2027.','Legacy speech models. OpenAI plans to retire them on January 6, 2027.','Modelos de voz antiguos. OpenAI prevé retirarlos el 06/01/2027.')}</small>}
    {error && <small role="alert">{error}</small>}
    {talk && busy && (subtitles||dictation) && <TextArea slot="Voice2" className="voice-cc" aria-label={t('Resultado','Result','Resultado')} ref={captions} rows={4} value={output} readOnly/>}
    {busy?<div className="row voice-controls">{!talk && <span className="space" role="status">{statuses[status]}</span>}
      {talk && !dictation && <button aria-pressed={subtitles} onClick={()=>display(!subtitles)}><Captions size={20}/>{t('Legendas','Captions','Subtítulos')}</button>}
      {status==='talking' && <button aria-pressed={muted} onClick={()=>{stream.current?.getAudioTracks().forEach(track=>track.enabled=muted);mute(!muted)}}>
        {muted?<Mic size={16}/>:<MicOff size={16}/>}{muted?t('Ativar','Unmute','Activar'):t('Silenciar','Mute','Silenciar')}</button>}
      <button className="primary" onClick={()=>{if(recording.current?.state==='recording')recording.current.stop();else if(status==='talking' && finishSession.current){state('processing');finishSession.current()}else stop()}}><Square size={14}/>{t('Parar','Stop','Parar')}</button>
    </div>:!ready?<button className="primary" onClick={keys}>{t('Configurar chave OpenAI','Set OpenAI key','Configurar clave OpenAI')}</button>:
      <button className="primary" disabled={speech?!text.trim():!talk&&(!file||invalid||mode==='analyze'&&!text.trim())} onClick={()=>void run()}>
        {dictation?t('Iniciar ditado','Start dictation','Iniciar dictado'):talk?t('Iniciar conversa','Start conversation','Iniciar conversación'):mode==='analyze'?t('Analisar áudio','Analyze audio','Analizar audio'):mode==='transcribe'?t('Transcrever áudio','Transcribe audio','Transcribir audio'):t('Gerar MP3','Generate MP3','Generar MP3')}</button>}
    {outputUrl && speech && <><audio controls src={outputUrl}/><a href={outputUrl} download="Lume.mp3"><Download size={16}/> MP3</a></>}
    {output && !(talk&&busy) && <><TextArea slot="Voice3" ref={captions} aria-label={t('Resultado','Result','Resultado')} rows={5} readOnly={busy||talk&&!dictation} value={output} onChange={e=>show(e.target.value)}/>
      {(!talk||dictation) && <button disabled={busy} onClick={()=>insert(output)}>{t('Adicionar ao rascunho','Add to draft','Añadir al borrador')}</button>}</>}
  </Dialog>
}
