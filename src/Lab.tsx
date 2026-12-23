import {t,locale} from './i18n.ts'
import {useEffect,useMemo,useRef,useState} from 'react'
import {AudioLines,ChevronDown,FlaskConical,Image,Play,RefreshCw,Square,Text,Video} from 'lucide-react'
import {Dialog,Switch} from './common.tsx'
import {estimate,modelTitle,type Keys} from './chat.ts'
import {resolveModel,models} from '../shared/models.ts'
import {profiles} from './connections.ts'
import {exerciseLabel,challenge,exercises,compareSample,resultsByModel,supportsVision,trialCosts,trialReport,type Mode,type Trial} from './experiments.ts'
import {costLabel,incomplete,overrides} from './pricing.ts'
import {LabMedia,type Capture} from './LabMedia.tsx'
import './lab.css'

const tabs={Texto:Text,Imagem:Image,Áudio:AudioLines,Vídeo:Video}
function report(rows:ReturnType<typeof trialReport>){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'text/plain;charset=utf-8'}))
  link.download='lume-testes.txt'
  document.body.appendChild(link)
  link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}

export default function Lab({initial,access,close,suffix}:{initial:string,access:Keys,close:()=>void,suffix:string}){
  const [mode,change]=useState<Mode>('Texto'),[title,pick]=useState(exercises.Texto[0])
  const [level,scale]=useState(1),[seed,roll]=useState(0)
  const [probe,edit]=useState(()=>challenge(title,level))
  const [id,select]=useState(initial),[other,compare]=useState('')
  const [running,state]=useState(''),[count,repeat]=useState(1),[live,follow]=useState(false)
  const [error,fail]=useState(''),[partial,stream]=useState('')
  const [blindFailure,hideFailure]=useState(false)
  const [results,save]=useState<Trial[]>([])
  const capture=useRef<Capture|null>(null),stop=useRef<AbortController|null>(null)
  const [blind,hide]=useState(false),[revealed,reveal]=useState(false)
  const sequence=useRef(0)
  const [confirm,ask]=useState(false)
  const showRef=useRef<HTMLDivElement>(null)
  const video=mode==='Vídeo'
  const locked=!!running
  const choices=useMemo(()=>[...new Set([initial,...profiles().filter(p=>p.kind==='chat').map(p=>p.id),...models.map(m=>m.id)])]
    .filter(key=>{
      const m=resolveModel(key)
      return m && !m.picture && !m.unavailable
    }),[initial])
  const targets=other?[id,other]:[id]
  const ready=targets.every(key=>{
    const m=resolveModel(key)
    return m && !m.picture && !m.unavailable && (m.provider==='studio'||access[m.provider])
  })
  const canSee=mode!=='Imagem' && !video || targets.every(supportsVision)
  const generated=mode==='Texto' && !['Personalizado','Leitura crítica'].includes(title) ||
    mode==='Imagem' && ['Código minúsculo','Contar formas'].includes(title)
  const stats=useMemo(()=>resultsByModel(results),[results])
  const tests=[...stats.values()].reduce((sum,group)=>({
    hits:sum.hits+group.hits,graded:sum.graded+group.graded,elapsed:sum.elapsed+group.elapsed
  }),{hits:0,graded:0,elapsed:0})
  const hiddenModels=(results.some(r=>r.alias) || !!error && blindFailure) && !revealed
  const custom=useMemo(()=>{
    try{return overrides(localStorage.getItem('lume.rates.1'+suffix))}
    catch{return {}}
  },[suffix])
  const costs=useMemo(()=>trialCosts(results,custom),[results,custom])
  const download=()=>report(trialReport(results,custom,revealed))
  const seconds=(ms:number)=>(ms/1000).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+' s'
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
    let sending=false
    hideFailure(false)
    const order=pair && Math.random()<.5?[other,id]:targets
    if(pair)reveal(false)
    state(t('Preparando amostra…','Preparing sample…','Preparando muestra…'))
    try {
      for(let index=0;index<count;index++){
        const sample=mode==='Texto'?{text:''}:await capture.current?.(signal,video && live)
        if(!sample)throw Error(t('Escolha um arquivo e aguarde a prévia.','Choose a file and wait for the preview.','Elige un archivo y espera la vista previa.'))
        const text=[probe.text.trim(),sample.text].filter(Boolean).join('\n\n')
        if(!probe.text.trim())throw Error(t('Escreva uma tarefa para o modelo.','Enter a task for the model.','Escribe una tarea para el modelo.'))
        const batch=++sequence.current
        const aliasFor=(key:string)=>pair?(key===order[0]?'A':'B'):undefined
        const started=(key:string)=>{
          sending=true
          const alias=aliasFor(key)
          state((index+1)+'/'+count+' · '+(alias?t('Resposta ','Response ','Respuesta ')+alias:modelTitle(key)))
        }
        const task={...sample,text,expected:probe.expected?.trim()||sample.expected}
        for await(const result of compareSample(order,title,task,signal,started,stream)){
          sending=false
          save(old=>[{...result,batch,alias:aliasFor(result.model)},...old])
          stream('')
        }
      }
    } catch(e){
      hideFailure(!!pair && sending && !signal.aborted)
      fail(signal.aborted?t('Teste interrompido. As respostas concluídas foram mantidas.','Test interrupted. Completed responses were kept.','Prueba interrumpida. Se conservaron las respuestas completas.'):e instanceof Error?e.message:t('Não foi possível concluir.','Could not finish.','No se pudo completar.'))
    } finally {
      stop.current=null
      showRef.current?.querySelector('video')?.pause()
      state('');stream('')
      requestAnimationFrame(()=>showRef.current?.scrollIntoView({block:'nearest'}))
    }
  }
  return <Dialog className="workshop lab" heading={t('Modo Teste','Test mode','Modo de prueba')} close={leave}>
    <div className="lab-nav" inert={locked}>
      {(Object.keys(tabs) as Mode[]).map(key=>{
        const Icon=tabs[key]
        return <button key={key} aria-pressed={key===mode} onClick={()=>{if(key!==mode)choose(key,exercises[key][0])}}><Icon size={17}/>{exerciseLabel(key)}</button>
      })}
    </div>
    <div className="lab-grid" ref={showRef}>
      <div className="lab-input" inert={locked}>
        <div className="field">
          <label htmlFor="experiment">{t('Experimento','Experiment','Experimento')}</label>
          <select id="experiment" value={title} onChange={e=>choose(mode,e.target.value)}>{exercises[mode].map(x=><option key={x} value={x}>{exerciseLabel(x)}</option>)}</select>
        </div>
        {generated && <div className="lab-level">
          <label>{t('Dificuldade ·','Difficulty ·','Dificultad ·')} {level}<input aria-label={t('Dificuldade','Difficulty','Dificultad')} type="range" min="1" max="5" value={level} onChange={e=>choose(mode,title,Number(e.target.value))}/></label>
          <button onClick={()=>choose(mode,title)}><RefreshCw size={15}/>{t('Nova amostra','New sample','Nueva muestra')}</button>
        </div>}
        {mode!=='Texto' && <LabMedia mode={mode} title={title} seed={seed} level={level} bridge={capture} key={mode}
          gemini={targets.every(k=>resolveModel(k)?.provider==='gemini')}/>}
        <label className="field">{t('Tarefa','Task','Tarea')}<textarea value={probe.text} rows={mode==='Texto'?6:3} placeholder={t('Escreva o que quer testar…','Describe what you want to test…','Escribe lo que quieres probar…')} onChange={e=>edit({...probe,text:e.target.value})}/></label>
        {mode==='Texto' && <small>{probe.text.length.toLocaleString(locale())} {t('caracteres · ≈','characters · ≈','caracteres · ≈')} {estimate(probe.text.trim()).toLocaleString(locale())} tokens</small>}
        <details><summary>{t('Gabarito local','Local answer key','Solución local')} {probe.expected?t('· ativo','· active','· activa'):''}</summary>
          <label className="field">{t('Resposta esperada','Expected answer','Respuesta esperada')}<input placeholder={t('Opcional','Optional','Opcional')} value={probe.expected??''} onChange={e=>edit({...probe,expected:e.target.value})}/></label>
          <small>{t('Comparação exata após retirar espaços nas extremidades. O gabarito não é enviado. Nos desafios visuais gerados, o quadro inteiro tem gabarito automático.','Exact match after trimming leading and trailing spaces. The answer key stays local. Generated visual tasks have an automatic answer key for the full frame.','Comparación exacta tras quitar espacios al principio y al final. La solución no se envía. En las pruebas visuales generadas, el cuadro completo tiene solución automática.')}</small>
        </details>
      </div>
      <div className="lab-output">
        <div inert={locked} className="lab-config">
          <label className="field">{t('Modelo','Model','Modelo')}<select value={id} onChange={e=>{select(e.target.value);if(other===e.target.value)compare('')}}>
            {!choices.includes(id) && <option value={id} disabled>{t('Modelo indisponível','Model unavailable','Modelo no disponible')}</option>}
            {choices.map(k=><option key={k} value={k}>{modelTitle(k)}</option>)}</select></label>
          <label className="field">{t('Comparar com','Compare with','Comparar con')}<select value={other} onChange={e=>compare(e.target.value)}>
            <option value="">{t('Sem comparação','No comparison','Sin comparación')}</option>
            {choices.filter(k=>k!==id).map(k=><option value={k} key={k}>{modelTitle(k)}</option>)}
          </select></label>
          {other && <Switch title={t('Comparação às cegas','Blind comparison','Comparación a ciegas')} text={t('A e B em ordem aleatória. Avalie antes de revelar os modelos.','A and B in random order. Rate before revealing the models.','A y B en orden aleatorio. Evalúa antes de revelar los modelos.')} on={blind} change={hide}/>}
          <label className="field">{video?t('Sequências','Sequences','Secuencias'):t('Repetições','Repetitions','Repeticiones')}<select value={count} onChange={e=>repeat(+e.target.value)}>
            {[1,2,3,5,10].map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>
          {video && <Switch title={t('Acompanhar reprodução','Keep playing','Continuar la reproducción')} text={t('Enquanto a IA responde, o vídeo continua. Intervalos podem ficar sem análise. Desligue para pausar entre sequências.','Video continues while the AI responds. Some segments may be skipped. Turn off to pause between sequences.','El vídeo continúa mientras la IA responde. Algunos tramos pueden quedar sin analizar. Desactiva para pausar entre secuencias.')} on={live} change={follow}/>}
        </div>
        <small>{t('Somente a tarefa e a amostra vão aos modelos escolhidos. Sem histórico, sistema do VCS ou ferramentas. Cada envio pode ter custo.','Only the task and sample go to the selected models. No history, VCS system prompt or tools. Each request may incur charges.','Los modelos seleccionados solo reciben la tarea y la muestra. Se omiten el historial, las instrucciones del sistema del VCS y las herramientas. Cada envío puede tener un coste.')}</small>
        {!ready?<p role="status">{t('Configure a chave do provedor em Chaves de API ou escolha um modelo conectado.','Set up your provider key under API keys or choose a connected model.','Configura la clave del proveedor en Claves de API o elige un modelo conectado.')}</p>:
          !canSee?<p role="status">{t('Selecione um modelo com visão para esta amostra.','Choose a vision model for this sample.','Selecciona un modelo con visión para esta muestra.')}</p>:null}
        <div className="lab-run">
          {locked?<button onClick={()=>stop.current?.abort()}><Square size={14}/>{t('Parar','Stop','Detener')}</button>:
            <button className="primary" onClick={()=>void run()} disabled={!ready||!canSee||!probe.text.trim()}>
              <Play size={15}/>{t('Executar teste','Run test','Ejecutar prueba')}</button>}
          <small aria-live="polite">{running||((count*targets.length)+' '+(count*targets.length===1?t('envio','request','envío'):t('envios','requests','envíos')))}</small>
        </div>
        {error && <p role="alert">{hiddenModels && blindFailure?
          t('Um envio falhou. Revele os modelos para ver o erro.','A request failed. Reveal models to see the error.','Un envío falló. Revela los modelos para ver el error.'):error}</p>}
        {partial && <pre>{partial}</pre>}
        {!!results.length && <div className="lab-stats">
          <strong>{results.length} {results.length===1?t('resultado','result','resultado'):t('resultados','results','resultados')}</strong>
          <small>{tests.graded?tests.hits+'/'+tests.graded+t(' acertos · ',' correct · ',' aciertos · '):''}{seconds(tests.elapsed/results.length)} {t('em média','on average','de media')}</small>
          {!hiddenModels && <span className="lab-cost">USD {costLabel(costs.total)}</span>}
          <button onClick={download}>{hiddenModels?t('Exportar às cegas','Blind export','Exportar a ciegas'):t('Exportar','Export','Exportar')}</button>
        </div>}
        {!hiddenModels && incomplete(costs.total) && <small>{costs.total.priced?
          t('* Parcial. Há custos sem dados.','* Partial. Some costs are unavailable.','* Parcial. Faltan datos de coste.'):
          t('Sem tarifa ou consumo informado.','Rate or usage unavailable.','Sin tarifa o consumo informado.')}</small>}
        {!hiddenModels && costs.total.unknownCache && <small>{t('Cache desconhecido calculado como entrada comum.','Unknown cache priced as regular input.','Caché desconocida calculada como entrada normal.')}</small>}
        {hiddenModels && <button disabled={locked} onClick={()=>reveal(true)}>{t('Revelar modelos','Reveal models','Revelar modelos')}</button>}
        {!hiddenModels && stats.size>1 && <details className="lab-comparison">
          <summary>{t('Por modelo','By model','Por modelo')}</summary>
          <div className="lab-cost-table" tabIndex={0}><table>
            <thead><tr><th scope="col">{t('Modelo','Model','Modelo')}</th><th scope="col">{t('Acertos','Correct','Aciertos')}</th><th scope="col">{t('Tempo médio','Avg. time','Tiempo medio')}</th><th scope="col">USD</th></tr></thead>
            <tbody>{[...stats].map(([key,g])=><tr key={key}>
              <th scope="row">{modelTitle(key)} ({g.count})</th>
              <td>{g.graded?g.hits+'/'+g.graded:'—'}</td>
              <td>{seconds(g.elapsed/g.count)}</td>
              <td>{costLabel(costs.models.get(key)!)}</td>
            </tr>)}</tbody>
          </table></div>
        </details>}
        <div className="lab-trials">
          {!results.length && !running && <div className="lab-empty"><FlaskConical size={24}/><strong>{t('Resultados da sessão','Session results','Resultados de la sesión')}</strong><small>{t('Compare respostas, tempo e tokens.','Compare responses, time and tokens.','Compara respuestas, tiempo y tokens.')}</small></div>}
          {results.map((r,i)=><details key={results.length-i} open={i===0}>
            <summary><ChevronDown size={15}/>{r.alias?`#${r.batch} · ${r.alias}${revealed?' · '+modelTitle(r.model):''}`:modelTitle(r.model)}{r.match!==undefined && <b>{r.match?t('Acertou','Correct','Correcto'):t('Divergiu','Mismatch','No coincide')}</b>}</summary>
            <small>{exerciseLabel(r.title)} · {r.span && r.span+' · '}{seconds(r.elapsed)}{r.first!==undefined?t(' · início ',' · start ',' · inicio ')+Math.round(r.first)+' ms':''}
              {r.input!==undefined?' · '+r.input+t(' entrada / ',' input / ',' entrada / ')+r.output+t(' saída',' output',' salida'):''}</small>
            <pre>{r.response}</pre>
            {r.expected && <small>{t('Esperado ·','Expected ·','Esperado ·')} {r.expected}</small>}
            {r.alias && <button className="lab-vote" aria-pressed={!!r.vote} onClick={()=>save(old=>old.map(item=>item.batch===r.batch?{...item,vote:item===r && !r.vote}:item))}>
              {r.vote?t('Minha escolha','My choice','Mi elección'):t('Prefiro esta resposta','I prefer this response','Prefiero esta respuesta')}</button>}
            {r.warning && (!r.alias || revealed) && <p role="alert">{r.warning}</p>}
          </details>)}
        </div>
      </div>
    </div>
    {confirm && <div className="lab-leave"><span>{t('Os resultados desta sessão serão descartados.','Results from this session will be discarded.','Se descartarán los resultados de esta sesión.')}</span>
      <button onClick={()=>ask(false)}>{t('Ficar','Stay','Quedarme')}</button><button onClick={()=>{download();close()}}>{hiddenModels?t('Exportar às cegas e sair','Blind export and exit','Exportar a ciegas y salir'):t('Exportar e sair','Export and exit','Exportar y salir')}</button>
      <button className="discard" onClick={close}>{t('Sair','Exit','Salir')}</button></div>}
  </Dialog>
}
