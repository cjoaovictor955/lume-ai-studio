import {t} from '../ui/i18n.ts'
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {PickFiles} from '../vcs/Documents.tsx'
import {envelope,movement,wav,type Mode,type Sample} from './experiments.ts'
import type {Pattern} from './session.ts'
import {Switch} from '../ui/common.tsx'

export type Capture=(signal:AbortSignal,live?:boolean)=>Promise<Sample>
type Props={bridge:RefObject<Capture|null>,title:string,level:number,mode:Mode,nativeAudio:boolean,drawing?:Pattern,onEdit:()=>void}
const whole={x:0,y:0,w:1,h:1}
type Box=typeof whole
function canvas(w:number,h:number){
  const c=document.createElement('canvas')
  c.width=w;c.height=h
  return c
}
function photo(c:HTMLCanvasElement){
  return {name:'amostra.jpg',mime:'image/jpeg' as const,data:c.toDataURL('image/jpeg',.92).split(',')[1]}
}
function pattern(drawing:Pattern,level:number){
  const c=canvas(800,400),ctx=c.getContext('2d')!
  ctx.fillStyle='#131b2b';ctx.fillRect(0,0,800,400)
  ctx.fillStyle='#bee4ff'
  if('code' in drawing){
    const {code}=drawing
    ctx.font='bold '+(52-8*level)+'px monospace'
    ctx.textAlign='center';ctx.fillText(code,400,208)
    return {c,expected:code}
  }
  const cols=4+level*2,step=800/cols
  let n=0
  for(let i=0;i<drawing.circles.length;i++){
    const x=(i%cols+.5)*step,y=(Math.floor(i/cols)+.5)*step
    ctx.fillStyle=['#acd2fc','#b9eed9','#e6c6ff'][i%3]
    if(drawing.circles[i]){
      n++;ctx.beginPath();ctx.arc(x,y,step*.31,0,2*Math.PI);ctx.fill()
    }else ctx.fillRect(x-step*.31,y-step*.31,step*.62,step*.62)
  }
  return {c,expected:String(n)}
}

function Sound({bridge,nativeAudio,title,onEdit}:Props) {
  const [file,set]=useState<File>()
  const [url,link]=useState('')
  const [buffer,decoded]=useState<AudioBuffer>()
  const [error,fail]=useState('')
  const [start,seek]=useState(0),[seconds,duration]=useState(5)
  const [playing,play]=useState(false)
  const [signalOnly,toggle]=useState(false)
  const plot=useRef<HTMLCanvasElement>(null)
  const player=useRef<HTMLAudioElement>(null)
  const native=nativeAudio && !signalOnly
  useEffect(()=>{
    if(!file)return
    const uri=URL.createObjectURL(file)
    link(uri)
    let active=true
    void file.arrayBuffer().then(b=>new OfflineAudioContext(1,1,16000).decodeAudioData(b)).then(b=>{
      if(active)decoded(b)
    }).catch(()=>{if(active)fail(t('Não foi possível decodificar o clipe. Experimente um WAV mais curto.','Could not decode the clip. Try a shorter WAV.','No se pudo decodificar el clip. Prueba con un WAV más corto.'))})
    return ()=>{active=false;URL.revokeObjectURL(uri)}
  },[file])
  useLayoutEffect(()=>{
    bridge.current=null
    if(!buffer || !plot.current)return
    const offset=Math.floor(start*buffer.sampleRate)
    const frames=Math.min(buffer.length-offset,seconds*buffer.sampleRate)
    if(frames<1)return
    const mono=new Float32Array(frames)
    for(let i=0;i<buffer.numberOfChannels;i++){
      const channel=buffer.getChannelData(i)
      for(let j=0;j<frames;j++)mono[j]+=channel[offset+j]/buffer.numberOfChannels
    }
    const bars=envelope(mono,Math.ceil(mono.length/180))
    const ctx=plot.current.getContext('2d')!
    ctx.clearRect(0,0,720,120)
    const peak=Math.max(1,...bars)
    bars.forEach((b,i)=>{
      const height=1+110*b/peak
      ctx.fillStyle=i%20===0?'#b4f3dd':'#a3bdff'
      ctx.fillRect(4*i,60-height/2,2,height)
    })
    const span=start.toFixed(1)+' – '+(start+frames/buffer.sampleRate).toFixed(1)+' s'
    bridge.current=async()=>{
      if(!native && title!=='Ritmo e pausas' && title!=='Personalizado')
        throw Error(t('Este desafio precisa do som. Escolha Gemini ou GPT-6.3 Astra ou use Ritmo e pausas.','This task requires sound. Choose Gemini or GPT-6.3 Astra or use Rhythm and pauses.','Este ejercicio requiere sonido. Elige Gemini o GPT-6.3 Astra o usa Ritmo y pausas.'))
      return native?{span,text:t('Trecho de áudio ','Audio clip ','Fragmento de audio ')+span+'.',audioWav:wav(mono,buffer.sampleRate)}:
        {span,text:t('Sem áudio. Apenas energia RMS × 1000 a cada 0,1 s a partir de ','No audio. Only RMS energy × 1000 every 0.1 s starting at ','Sin audio. Solo energía RMS × 1000 cada 0,1 s a partir de ')+start+t(' s. Não deduza palavras. ',' s. Do not infer words. ',' s. No deduzcas palabras. ')+envelope(mono,buffer.sampleRate/10).join(',')}
    }
    return ()=>{bridge.current=null}
  },[buffer,start,seconds,native,bridge,title])
  return <>
    <PickFiles label={file?.name??t('Abrir áudio','Open audio','Abrir audio')} more={t('Clipe curto · WAV, MP3 ou outro formato compatível','Short clip · WAV, MP3 or another supported format','Clip corto · WAV, MP3 u otro formato compatible')} accept="audio/*" add={([f])=>{
      // A rejected replacement must not leave the previous clip ready to send.
      onEdit()
      player.current?.pause()
      bridge.current=null
      play(false);decoded(undefined);seek(0)
      if(f.size>32*1024*1024){set(undefined);fail(t('Use um clipe de áudio de até 32 MiB.','Use an audio clip up to 32 MiB.','Usa un clip de audio de hasta 32 MiB.'));return}
      fail('');set(f)
    }}/>
    {error?<p role="alert">{error}</p>:file && !buffer?<small>{t('Lendo áudio…','Reading audio…','Leyendo audio…')}</small>:null}
    {buffer && <>
      <canvas className="sound-plot" aria-label={t('Energia do trecho','Clip energy','Energía del fragmento')} ref={plot} width={720} height={120}/>
      <audio hidden ref={player} src={url} onPlay={()=>play(true)} onPause={()=>play(false)} onTimeUpdate={e=>{if(e.currentTarget.currentTime>=start+seconds)e.currentTarget.pause()}}/>
      <button type="button" className="play-clip" onClick={()=>{
        const audio=player.current!
        if(!audio.paused){audio.pause();return}
        audio.currentTime=start
        void audio.play().catch(()=>fail(t('A reprodução não está disponível.','Playback is unavailable.','La reproducción no está disponible.')))
      }}>{playing?t('Parar prévia','Stop preview','Detener vista previa'):t('Ouvir trecho','Play clip','Escuchar fragmento')} · {Math.min(seconds,buffer.duration-start).toFixed(1)} s</button>
      <label className="field">{t('Início ·','Start ·','Inicio ·')} {start.toFixed(1)} s<input type="range" step=".1" min={0} max={Math.max(0,buffer.duration-.1)} value={start} onChange={e=>{
        seek(e.target.valueAsNumber);if(player.current)player.current.currentTime=e.target.valueAsNumber
      }}/></label>
      <label className="field">{t('Duração · até','Duration · up to','Duración · hasta')} {seconds} s<input type="range" min={1} max={30} value={seconds} onChange={e=>duration(e.target.valueAsNumber)}/></label>
    </>}
    {nativeAudio && <Switch title={t('Enviar somente energia','Send energy only','Enviar solo energía')} on={signalOnly} change={next=>{onEdit();toggle(next)}}/>}
    <small>{native?t('O modelo recebe o recorte em WAV mono.','The model receives the clip as mono WAV.','El modelo recibe el fragmento en WAV mono.'):t('Só as medidas de energia são enviadas. Para análise de fala, escolha Gemini ou GPT-6.3 Astra nos dois lados ou desative a comparação.','Only energy measurements are sent. For speech analysis, select Gemini or GPT-6.3 Astra on both sides or disable comparison.','Solo se envían mediciones de energía. Para analizar el habla, elige Gemini o GPT-6.3 Astra en ambos lados o desactiva la comparación.')}</small>
  </>
}

const dimensions=(source:HTMLVideoElement|HTMLImageElement|HTMLCanvasElement)=>source instanceof HTMLVideoElement?
  [source.videoWidth,source.videoHeight]:source instanceof HTMLImageElement?[source.naturalWidth,source.naturalHeight]:[source.width,source.height]
function draw(c:HTMLCanvasElement,source:HTMLVideoElement|HTMLImageElement|HTMLCanvasElement,box:Box,filter='none'){
  const [w,h]=dimensions(source)
  const ctx=c.getContext('2d')!
  ctx.filter=filter
  ctx.drawImage(source,box.x*w,box.y*h,box.w*w,box.h*h,0,0,c.width,c.height)
}
function collection(frames:{c:HTMLCanvasElement,t:number}[],percent:number):Sample{
  const cols=Math.min(3,frames.length),rows=Math.ceil(frames.length/cols)
  const h=frames[0].c.height,w=frames[0].c.width
  const sheet=canvas(w*cols,(h+28)*rows)
  const ctx=sheet.getContext('2d')!
  ctx.fillStyle='#101116';ctx.fillRect(0,0,sheet.width,sheet.height)
  ctx.fillStyle='white';ctx.font='16px monospace'
  frames.forEach(({c,t},i)=>{
    const x=i%cols*w,y=Math.floor(i/cols)*(h+28)
    ctx.drawImage(c,x,y);ctx.fillText((i+1)+' / '+t.toFixed(2)+' s',x+6,y+h+19)
  })
  const span=frames[0].t.toFixed(2)+' – '+frames.at(-1)!.t.toFixed(2)+' s'
  return {span,files:[photo(sheet)],text:t('Sequência sem áudio, da esquerda para a direita, linha a linha. ','Silent sequence, left to right, row by row. ','Secuencia sin audio, de izquierda a derecha, fila por fila. ')+frames.length+t(' quadros em ',' frames in ',' fotogramas en ')+span+t('. Variação média de pixels na região: ','. Average pixel change in region: ','. Variación media de píxeles en la región: ')+percent.toFixed(2)+'%.'}
}

function Visual({mode,bridge,level,drawing,onEdit}:Props){
  const video=mode==='Vídeo'
  const generated=!!drawing
  const [src,url]=useState(''),[file,setFile]=useState<File>()
  const [box,setBox]=useState(whole),[filter,adjust]=useState('none')
  const select=(next:Box)=>{onEdit();setBox(next)}
  const [ready,loaded]=useState(false),[error,fail]=useState('')
  const [rate,speed]=useState(1)
  const [count,setCount]=useState(9)
  const [signal,delta]=useState(0)
  const image=useRef<HTMLImageElement>(null),movie=useRef<HTMLVideoElement>(null)
  const guide=useRef<HTMLCanvasElement>(null)
  const motionGrid=useRef<HTMLCanvasElement|null>(null)
  const expected=useRef('')
  const drag=useRef<{id:number,x:number,y:number}|null>(null)
  useEffect(()=>{
    loaded(false)
    setBox(whole);fail('');expected.current='';delta(0)
    if(drawing){
      const sample=pattern(drawing,level)
      expected.current=sample.expected
      url(sample.c.toDataURL())
    }else if(file){
      const u=URL.createObjectURL(file)
      url(u)
      return ()=>URL.revokeObjectURL(u)
    }else url('')
  },[drawing,file,level])
  useLayoutEffect(()=>{
    bridge.current=null
    const v=movie.current
    const source=video?v:image.current
    const overlay=guide.current
    if(!ready || !source || !overlay || error)return
    const [w,h]=dimensions(source)
    const ctx=overlay.getContext('2d')!
    // Assigning the same dimensions on each pointer move clears and reallocates the canvas.
    const height=Math.max(1,Math.min(1600,Math.round(h*880/w)))
    if(overlay.width!==880)overlay.width=880
    if(overlay.height!==height)overlay.height=height
    const x=box.x*overlay.width,y=box.y*overlay.height,bw=box.w*overlay.width,bh=box.h*overlay.height
    const grid=v?(motionGrid.current??=canvas(48,24)):null
    const pixels=grid?.getContext('2d',{willReadFrequently:true})
    let previous:Uint8ClampedArray|undefined
    let last=-1,clock=0,active=true
    const drawGuide=()=>{
      ctx.clearRect(0,0,overlay.width,overlay.height)
      if(box!==whole){
        ctx.fillStyle='#0008';ctx.fillRect(0,0,overlay.width,overlay.height)
        ctx.clearRect(x,y,bw,bh)
        ctx.strokeStyle='#85f8de';ctx.lineWidth=3;ctx.strokeRect(x,y,bw,bh)
      }
      if(v && grid && pixels && v.readyState>=2 && !v.seeking){
        draw(grid,v,box)
        const data=pixels.getImageData(0,0,48,24).data
        if(previous){
          const m=movement(data,previous)
          ctx.lineWidth=2
          m.lines.forEach((strength,i)=>{
            if(strength<.012)return
            ctx.strokeStyle='rgba(103,255,215,'+Math.min(1,strength*5)+')'
            const py=y+(i+.5)*bh/24
            ctx.beginPath();ctx.moveTo(x,py);ctx.lineTo(x+bw*Math.min(1,strength*4),py);ctx.stroke()
          })
          delta(m.percent)
        }
        previous=data
      }
    }
    function tick(){
      if(!active || !v)return
      if(Math.abs(last-v.currentTime)>.06){last=v.currentTime;drawGuide()}
      if(!v.paused)clock=requestAnimationFrame(tick)
    }
    const resume=()=>{cancelAnimationFrame(clock);tick()}
    // A jump in the timeline is not motion in the scene.
    const resetMotion=()=>{last=-1;previous=undefined;delta(0);resume()}
    if(v){
      v.playbackRate=rate;resetMotion()
      v.addEventListener('play',resume);v.addEventListener('seeked',resetMotion)
    }else drawGuide()
    bridge.current=async (abort,live)=>{
      abort.throwIfAborted()
      if(!v){
        const scale=Math.min(1,1440/Math.max(w*box.w,h*box.h))
        const c=canvas(Math.max(1,Math.round(w*box.w*scale)),Math.max(1,Math.round(h*box.h*scale)))
        draw(c,source,box,filter)
        return {files:[photo(c)],text:'',expected:box===whole?expected.current:undefined}
      }
      if(v.ended)throw Error(t('Fim do vídeo. Volte ao trecho que deseja testar.','End of video. Go back to the section you want to test.','Fin del vídeo. Vuelve al fragmento que quieras probar.'))
      const frames:{c:HTMLCanvasElement,t:number}[]=[]
      const scale=Math.min(360/(w*box.w),360/(h*box.h))
      const start=v.currentTime
      let sum=0
      const measures=canvas(48,24)
      const meter=measures.getContext('2d',{willReadFrequently:true})!
      let prev:Uint8ClampedArray|undefined
      const stop=()=>v.pause()
      abort.addEventListener('abort',stop)
      try {
        v.muted=true
        await v.play()
        const deadline=performance.now()+15000
        while(frames.length<count){
          abort.throwIfAborted()
          if(!active || v.error || performance.now()>deadline)throw Error(t('Vídeo interrompido. Confira o formato e a reprodução.','Video interrupted. Check the format and playback.','Vídeo interrumpido. Revisa el formato y la reproducción.'))
          const time=v.currentTime
          if(v.readyState>=2 && !v.seeking && (!frames.length || time-frames.at(-1)!.t>=.105)){
            const c=canvas(Math.max(1,Math.round(w*box.w*scale)),Math.max(1,Math.round(h*box.h*scale)))
            draw(c,v,box);frames.push({c,t:time})
            draw(measures,v,box)
            const data=meter.getImageData(0,0,48,24).data
            if(prev)sum+=movement(data,prev).percent
            prev=data
          }
          if(v.ended || v.paused || time-start>count*.3)break
          await new Promise(resolve=>setTimeout(resolve,20))
        }
      } finally {abort.removeEventListener('abort',stop);if(!live)v.pause()}
      if(frames.length<2)throw Error(t('Selecione um trecho com pelo menos dois quadros.','Select a clip with at least two frames.','Selecciona un fragmento con al menos dos fotogramas.'))
      return collection(frames,sum/(frames.length-1))
    }
    return ()=>{
      active=false;bridge.current=null;cancelAnimationFrame(clock)
      v?.removeEventListener('play',resume);v?.removeEventListener('seeked',resetMotion)
    }
  },[ready,box,bridge,video,filter,rate,count,error])
  return <>
    {!generated && <PickFiles label={file?.name??(video?t('Abrir vídeo','Open video','Abrir vídeo'):t('Abrir imagem','Open image','Abrir imagen'))} more={video?t('MP4 ou WebM · análise sem som','MP4 or WebM · silent analysis','MP4 o WebM · análisis sin sonido'):t('PNG, JPEG ou WebP · clique ou arraste','PNG, JPEG or WebP · click or drag','PNG, JPEG o WebP · haz clic o arrastra')} accept={video?'video/*':'image/png,image/jpeg,image/webp'} add={([f])=>{onEdit();loaded(false);setFile(f)}}/>}
    {src && <div className="lab-stage">
      {video?<video key={src} playsInline muted ref={movie} src={src} onLoadedData={()=>loaded(true)} onError={()=>fail(t('Não foi possível abrir o vídeo.','Could not open video.','No se pudo abrir el vídeo.'))}/>:
        <img ref={image} src={src} alt={t('Amostra do teste','Test sample','Muestra de prueba')} style={{filter}} onLoad={()=>loaded(true)} onError={()=>fail(t('Não foi possível abrir a imagem.','Could not open image.','No se pudo abrir la imagen.'))}/>}
      <canvas ref={guide} aria-label={t('Selecione um retângulo para análise','Select a rectangle to analyze','Selecciona un rectángulo para analizar')} onPointerDown={e=>{
        if(!e.isPrimary || e.button!==0 || drag.current)return
        const c=e.currentTarget,r=c.getBoundingClientRect()
        c.setPointerCapture(e.pointerId);drag.current={id:e.pointerId,x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height}
      }} onPointerMove={e=>{
        const p=drag.current
        if(!p || e.pointerId!==p.id)return
        const r=e.currentTarget.getBoundingClientRect()
        const x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))
        if(Math.abs(x-p.x)>.025 && Math.abs(y-p.y)>.025)select({x:Math.min(x,p.x),y:Math.min(y,p.y),w:Math.abs(x-p.x),h:Math.abs(y-p.y)})
      }} onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId)drag.current=null}}/>
    </div>}
    {error && <p role="alert">{error}</p>}
    {ready && !error && <>
      <div className="row">
        <button type="button" onClick={()=>select(whole)}>{t('Quadro inteiro','Full frame','Fotograma completo')}</button>
        <button type="button" onClick={()=>select({x:.25,y:.25,w:.5,h:.5})}>{t('Centro','Center','Centro')}</button>
        {video && <button type="button" onClick={()=>select({x:.32,y:.55,w:.36,h:.22})}>{t('Boca central','Centered mouth','Boca centrada')}</button>}
      </div>
      <small>{t('Arraste sobre a prévia para marcar o recorte. Só a área selecionada será analisada.','Drag on the preview to crop. Only the selected area will be analyzed.','Arrastra sobre la vista previa para recortar. Solo se analizará el área seleccionada.')}</small>
      <details className="lab-crop">
        <summary>{t('Ajustar recorte','Adjust crop','Ajustar recorte')}</summary>
        <div className="duo">
          {([
            ['w',t('Largura','Width','Ancho'),1],
            ['h',t('Altura','Height','Altura'),1],
            ['x',t('Esquerda','Left','Izquierda'),1-box.w],
            ['y',t('Topo','Top','Arriba'),1-box.h],
          ] as const).map(([key,label,max])=><label key={key} className="field">
            {label} · {Math.round(box[key]*100)}%
            <input type="range" min={key==='w'||key==='h'?3:0} max={Math.round(max*100)}
              disabled={max<.005} value={Math.round(box[key]*100)} onChange={e=>{
                const next={...box,[key]:e.target.valueAsNumber/100}
                next.x=Math.min(1-next.w,next.x)
                next.y=Math.min(1-next.h,next.y)
                select(next.w===1 && next.h===1?whole:next)
              }}/>
          </label>)}
        </div>
      </details>
      {video?<Playback movie={movie} signal={signal} rate={rate} speed={speed} count={count} size={setCount}/>:
        <label className="field">{t('Condição visual','Visual condition','Condición visual')}<select value={filter} onChange={e=>adjust(e.target.value)}>
          <option value="none">Original</option><option value="grayscale(1)">{t('Sem cores','Grayscale','Sin color')}</option><option value="blur(3px)">{t('Desfocado','Blurred','Desenfocado')}</option>
          <option value="brightness(.35)">{t('Pouca luz','Low light','Poca luz')}</option><option value="contrast(.4)">{t('Baixo contraste','Low contrast','Bajo contraste')}</option>
        </select></label>}
    </>}
    {video && <small>{t('As linhas verdes medem variação de pixels, inclusive movimento da câmera. O modelo recebe uma sequência de recortes sem som. Leitura labial é experimental e pode errar.','Green lines measure pixel changes, including camera movement. The model receives a sequence of silent crops. Lip reading is experimental and may be inaccurate.','Las líneas verdes miden cambios en los píxeles, incluido el movimiento de cámara. El modelo recibe una secuencia de recortes sin sonido. La lectura de labios es experimental y puede fallar.')}</small>}
  </>
}
function Playback({movie,signal,rate,speed,count,size}:{movie:RefObject<HTMLVideoElement|null>,signal:number,rate:number,speed:(n:number)=>void,count:number,size:(n:number)=>void}){
  const [time,seek]=useState(0),[playing,play]=useState(false)
  const [error,fail]=useState('')
  useEffect(()=>{
    const v=movie.current!
    const update=()=>{seek(v.currentTime);play(!v.paused)}
    update()
    const events=['timeupdate','play','pause','ended']
    events.forEach(name=>v.addEventListener(name,update))
    return ()=>events.forEach(name=>v.removeEventListener(name,update))
  },[movie])
  return <>
    <div className="row"><button type="button" onClick={()=>{const v=movie.current!;if(v.paused)void v.play().catch(()=>fail(t('Falha na reprodução.','Playback failed.','Error de reproducción.')));else v.pause()}}>{playing?t('Pausar','Pause','Pausar'):t('Reproduzir','Play','Reproducir')}</button>
      <small>{time.toFixed(2)} {t('s · variação','s · change','s · variación')} {signal.toFixed(1)}%</small></div>
    {error && <small role="alert">{error}</small>}
    <input aria-label={t('Posição no vídeo','Video position','Posición del vídeo')} type="range" step=".01" min="0" max={movie.current?.duration||1} value={time} onChange={e=>{movie.current!.currentTime=e.target.valueAsNumber}}/>
    <div className="duo">
      <label className="field">{t('Velocidade','Speed','Velocidad')}<select value={rate} onChange={e=>speed(+e.target.value)}>{[.25,.5,1,1.5].map(n=><option key={n} value={n}>{n}×</option>)}</select></label>
      <label className="field">{t('Sequência','Sequence','Secuencia')}<select value={count} onChange={e=>size(+e.target.value)}>{[3,6,9,12,18].map(n=><option key={n} value={n}>{n} {t('quadros','frames','fotogramas')}</option>)}</select></label>
    </div>
  </>
}
export function LabMedia(p:Props){return p.mode==='Áudio'?<Sound {...p}/>:<Visual {...p}/>}
