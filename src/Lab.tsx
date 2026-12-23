import {useEffect,useRef,useState} from 'react'
import {AudioLines,ChevronDown,FlaskConical,Image,Play,RefreshCw,Square,Text,Video} from 'lucide-react'
import {Dialog,Switch} from './common.tsx'
import {modelTitle,type Keys} from './chat.ts'
import {getModel,models} from '../shared/models.ts'
import {profiles} from './connections.ts'
import {challenge,exercises,experiment,supportsVision,type Mode,type Trial} from './experiments.ts'
import {LabMedia,type Capture} from './LabMedia.tsx'
import './lab.css'

const tabs={Texto:Text,Imagem:Image,Áudio:AudioLines,Vídeo:Video}
function report(rows:Trial[]){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'text/plain;charset=utf-8'}))
  link.download='lume-testes.txt'
  document.body.appendChild(link)
  link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}

export default function Lab({initial,access,close}:{initial:string,access:Keys,close:()=>void}){
  const [mode,change]=useState<Mode>('Texto'),[title,pick]=useState(exercises.Texto[0])
  const [level,scale]=useState(1),[seed,roll]=useState(0)
  const [probe,edit]=useState(()=>challenge(title,level))
  const [id,select]=useState(initial),[other,compare]=useState('')
  const [running,state]=useState(''),[count,repeat]=useState(1),[live,follow]=useState(false)
  const [error,fail]=useState(''),[partial,stream]=useState('')
  const [results,save]=useState<Trial[]>([])
  const capture=useRef<Capture|null>(null),stop=useRef<AbortController|null>(null)
  const [blind,hide]=useState(false),[revealed,reveal]=useState(false)
  const sequence=useRef(0)
  const [confirm,ask]=useState(false)
  const showRef=useRef<HTMLDivElement>(null)
  const video=mode==='Vídeo'
  const locked=!!running
  const choices=[...new Set([initial,...profiles().filter(p=>p.kind==='chat').map(p=>p.id),...models.map(m=>m.id)])]
    .filter(key=>!getModel(key).picture && !getModel(key).unavailable)
  const targets=other?[id,other]:[id]
  const ready=targets.every(key=>{
    const m=getModel(key)
    return m.provider==='studio'||access[m.provider]
  })
  const canSee=mode!=='Imagem' && !video || targets.every(supportsVision)
  const generated=mode==='Texto' && !['Personalizado','Leitura crítica'].includes(title) ||
    mode==='Imagem' && ['Código minúsculo','Contar formas'].includes(title)
  const tests=results.filter(r=>r.match!==undefined)
  const total=results.reduce((n,r)=>n+r.elapsed,0)
  useEffect(()=>()=>stop.current?.abort(),[])
  function choose(next:Mode,name:string,difficulty=level){
    change(next);pick(name);scale(difficulty);edit(challenge(name,difficulty));roll(v=>v+1);fail('')
  }
  function leave(){
    if(locked){stop.current?.abort();return}
    if(results.length){ask(true);return}
    close()
  }
  async function run(){
    if(stop.current)return
    const control=new AbortController()
    stop.current=control
    const signal=control.signal
    fail('')
    ask(false)
    const pair=other && blind
    const order=pair && Math.random()<.5?[other,id]:targets
    if(pair)reveal(false)
    state('Preparando amostra…')
    try {
      for(let index=0;index<count;index++){
        const sample=mode==='Texto'?{text:''}:await capture.current?.(signal,video && live)
        if(!sample)throw Error('Escolha um arquivo e aguarde a prévia.')
        const text=[probe.text.trim(),sample.text].filter(Boolean).join('\n\n')
        if(!probe.text.trim())throw Error('Escreva uma tarefa para o modelo.')
        const batch=++sequence.current
        for(const key of order){
          signal.throwIfAborted()
          const alias=pair?(key===order[0]?'A':'B'):undefined
          state((index+1)+'/'+count+' · '+(alias?'Resposta '+alias:modelTitle(key)))
          const result=await experiment(key,title,{...sample,text,expected:probe.expected?.trim()||sample.expected},signal,stream)
          save(old=>[{...result,batch,alias},...old])
          stream('')
        }
      }
    } catch(e){
      fail(signal.aborted?'Teste interrompido. As respostas concluídas foram mantidas.':e instanceof Error?e.message:'Não foi possível concluir.')
    } finally {
      stop.current=null
      showRef.current?.querySelector('video')?.pause()
      state('');stream('')
      requestAnimationFrame(()=>showRef.current?.scrollIntoView({block:'nearest'}))
    }
  }
  return <Dialog className="workshop lab" heading="Modo Teste" close={leave}>
    <div className="lab-nav" inert={locked}>
      {(Object.keys(tabs) as Mode[]).map(key=>{
        const Icon=tabs[key]
        return <button key={key} aria-pressed={key===mode} onClick={()=>{if(key!==mode)choose(key,exercises[key][0])}}><Icon size={17}/>{key}</button>
      })}
    </div>
    <div className="lab-grid" ref={showRef}>
      <div className="lab-input" inert={locked}>
        <div className="field">
          <label htmlFor="experiment">Experimento</label>
          <select id="experiment" value={title} onChange={e=>choose(mode,e.target.value)}>{exercises[mode].map(x=><option key={x}>{x}</option>)}</select>
        </div>
        {generated && <div className="lab-level">
          <label>Dificuldade · {level}<input aria-label="Dificuldade" type="range" min="1" max="5" value={level} onChange={e=>choose(mode,title,Number(e.target.value))}/></label>
          <button onClick={()=>choose(mode,title)}><RefreshCw size={15}/>Nova amostra</button>
        </div>}
        {mode!=='Texto' && <LabMedia mode={mode} title={title} seed={seed} level={level} bridge={capture} key={mode}
          gemini={targets.every(k=>getModel(k).provider==='gemini')}/>}
        <label className="field">Tarefa<textarea value={probe.text} rows={mode==='Texto'?6:3} placeholder="Escreva o que quer testar…" onChange={e=>edit({...probe,text:e.target.value})}/></label>
        {mode==='Texto' && <small>{probe.text.length.toLocaleString('pt-BR')} caracteres · ≈ {Math.ceil(probe.text.length/3.5).toLocaleString('pt-BR')} tokens</small>}
        <details><summary>Gabarito local {probe.expected?'· ativo':''}</summary>
          <label className="field">Resposta esperada<input placeholder="Opcional" value={probe.expected??''} onChange={e=>edit({...probe,expected:e.target.value})}/></label>
          <small>Comparação exata após retirar espaços nas extremidades. O gabarito não é enviado. Nos desafios visuais gerados, o quadro inteiro tem gabarito automático.</small>
        </details>
      </div>
      <div className="lab-output">
        <div inert={locked} className="lab-config">
          <label className="field">Modelo<select value={id} onChange={e=>{select(e.target.value);if(other===e.target.value)compare('')}}>
            {choices.map(k=><option key={k} value={k}>{modelTitle(k)}</option>)}</select></label>
          <label className="field">Comparar com<select value={other} onChange={e=>compare(e.target.value)}>
            <option value="">Sem comparação</option>
            {choices.filter(k=>k!==id).map(k=><option value={k} key={k}>{modelTitle(k)}</option>)}
          </select></label>
          {other && <Switch title="Comparação às cegas" text="A e B em ordem aleatória. Avalie antes de revelar os modelos." on={blind} change={hide}/>}
          <label className="field">{video?'Sequências':'Repetições'}<select value={count} onChange={e=>repeat(+e.target.value)}>
            {[1,2,3,5,10].map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>
          {video && <Switch title="Acompanhar reprodução" text="Enquanto a IA responde, o vídeo continua. Intervalos podem ficar sem análise. Desligue para pausar entre sequências." on={live} change={follow}/>}
        </div>
        <small>Somente a tarefa e a amostra vão aos modelos escolhidos. Sem histórico, sistema do VCS ou ferramentas. Cada envio pode ter custo.</small>
        {!ready?<p role="status">Configure a chave do provedor em Chaves de API ou escolha um modelo conectado.</p>:
          !canSee?<p role="status">Selecione um modelo com visão para esta amostra.</p>:null}
        <div className="lab-run">
          {locked?<button onClick={()=>stop.current?.abort()}><Square size={14}/>Parar</button>:
            <button className="primary" onClick={()=>void run()} disabled={!ready||!canSee||!probe.text.trim()}>
              <Play size={15}/>Executar teste</button>}
          <small aria-live="polite">{running||((count*targets.length)+' '+(count*targets.length===1?'envio':'envios'))}</small>
        </div>
        {error && <p role="alert">{error}</p>}
        {partial && <pre>{partial}</pre>}
        {!!results.length && <div className="lab-stats">
          <strong>{results.length} {results.length===1?'resultado':'resultados'}</strong>
          <small>{tests.length?tests.filter(r=>r.match).length+'/'+tests.length+' acertos · ':''}{(total/results.length/1000).toFixed(2)} s em média</small>
          <button onClick={()=>report(results)}>Exportar</button>
        </div>}
        {results.some(r=>r.alias) && !revealed && <button disabled={locked} onClick={()=>reveal(true)}>Revelar modelos</button>}
        <div className="lab-trials">
          {!results.length && !running && <div className="lab-empty"><FlaskConical size={24}/><strong>Resultados da sessão</strong><small>Compare respostas, tempo e tokens.</small></div>}
          {results.map((r,i)=><details key={results.length-i} open={i===0}>
            <summary><ChevronDown size={15}/>{r.alias?`#${r.batch} · ${r.alias}${revealed?' · '+modelTitle(r.model):''}`:modelTitle(r.model)}{r.match!==undefined && <b>{r.match?'Acertou':'Divergiu'}</b>}</summary>
            <small>{r.title} · {r.span && r.span+' · '}{(r.elapsed/1000).toFixed(2)} s{r.first!==undefined?' · início '+Math.round(r.first)+' ms':''}
              {r.input!==undefined?' · '+r.input+' entrada / '+r.output+' saída':''}</small>
            <pre>{r.response}</pre>
            {r.expected && <small>Esperado · {r.expected}</small>}
            {r.alias && <button className="lab-vote" aria-pressed={!!r.vote} onClick={()=>save(old=>old.map(item=>item.batch===r.batch?{...item,vote:item===r && !r.vote}:item))}>
              {r.vote?'Minha escolha':'Prefiro esta resposta'}</button>}
            {r.warning && <p role="alert">{r.warning}</p>}
          </details>)}
        </div>
      </div>
    </div>
    {confirm && <div className="lab-leave"><span>Os resultados desta sessão serão descartados.</span>
      <button onClick={()=>ask(false)}>Ficar</button><button onClick={()=>{report(results);close()}}>Exportar e sair</button>
      <button className="discard" onClick={close}>Sair</button></div>}
  </Dialog>
}
