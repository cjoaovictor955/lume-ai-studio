import {TextArea} from '../ui/PanelGrip.tsx'
import {t,locale} from '../ui/i18n.ts'
import {useEffect,useMemo,useRef,useState} from 'react'
import {AudioLines,ChevronDown,FlaskConical,Image,Play,RefreshCw,Square,Text,Video} from 'lucide-react'
import {Dialog,Switch} from '../ui/common.tsx'
import {estimate,modelTitle,reply,type Keys} from '../chat/chat.ts'
import {PromptCache} from '../chat/cache.tsx'
import type {PromptCacheSettings} from '../../shared/promptCache.ts'
import {resolveModel,acceptsWav,models,withModel} from '../../shared/models.ts'
import {profiles} from '../models/connections.ts'
import {answerKey,exerciseLabel,exercises,comparisons,gradeTrial,resultsByModel,supportsVision,toggleVote,trialCosts,trialReport,type Grading,type Mode,type Trial} from './experiments.ts'
import {LabDrafts,makeRound,newDraft,resultList,runRound,type ResultView,type Round} from './session.ts'
import {costLabel,incomplete,overrides} from '../usage/pricing.ts'
import {LabMedia,type Capture} from './LabMedia.tsx'
import {TextSuite,saveJson} from './TextSuite.tsx'
import {checkSuite,retryTargets,type TestCase,type Retry} from './suite.ts'
import {ask as confirmAction} from '../ui/interface.ts'
import './lab.css'

const tabs={Texto:Text,Imagem:Image,Áudio:AudioLines,Vídeo:Video}
const rules={
  exact:()=>t('Exata','Exact','Exacta'),
  flexible:()=>t('Ignorar maiúsculas e espaços extras','Ignore case and extra spaces','Ignorar mayúsculas y espacios extra'),
  json:()=>t('Estrutura JSON','JSON structure','Estructura JSON'),
  lines:()=>t('Linhas em qualquer ordem','Lines in any order','Líneas en cualquier orden'),
} as const

export default function Lab({initial,access,close,suffix}:{initial:string,access:Keys,close:()=>void,suffix:string}){
  const [drafts]=useState(()=>new LabDrafts())
  const [suite,setSuite]=useState<TestCase[]>([])
  const [draft,setDraft]=useState(()=>newDraft('Texto'))
  const {mode,title,level,original,taskText,manual,pattern}=draft
  function keyIn(manual?:string){
    clearFailure()
    setDraft(old=>({...old,manual}))
  }
  const expected=useMemo(()=>answerKey(taskText,original.text,manual,original.expected),[taskText,original,manual])
  const task=useMemo(()=>taskText.trim(),[taskText])
  const tokens=useMemo(()=>estimate(task),[task])
  const [id,select]=useState(initial),[other,compare]=useState('')
  const [cacheByModel,setCacheByModel]=useState<Record<string,PromptCacheSettings|undefined>>({})
  function cacheControls(id:string) {
    const model=resolveModel(id)
    return model && <PromptCache settings={{...withModel(model),promptCache:cacheByModel[id]}}
      change={({promptCache})=>setCacheByModel(old=>({...old,[id]:promptCache}))}/>
  }
  const [running,state]=useState(''),[count,repeat]=useState(1),[live,follow]=useState(false)
  const [error,fail]=useState('')
  const preview=useRef<HTMLPreElement>(null)
  const [retry,setRetry]=useState<Retry>()
  const remaining=retry?.taskIndex===undefined?0:suite.length-retry.taskIndex-1
  const [trials,save]=useState<Trial[]>([])
  const [grading,grade]=useState<Grading>('exact')
  const [view,filter]=useState<ResultView>('all')
  const results=useMemo(()=>trials.map(row=>gradeTrial(row,grading)),[trials,grading])
  const capture=useRef<Capture|null>(null),stop=useRef<AbortController|null>(null)
  const [blind,hide]=useState(false)
  const [revealedThrough,lockVotes]=useState(0)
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
  const options=useMemo(()=>choices.map(k=><option key={k} value={k}>{modelTitle(k)}</option>),[choices])
  const targets=other?[id,other]:[id]
  const available=(key:string)=>{
    const m=resolveModel(key)
    return m && !m.picture && !m.unavailable && (m.provider==='studio'||access[m.provider])
  }
  const ready=targets.every(available)
  const retryReady=retry && retryTargets(retry,targets,remaining,revealedThrough).every(available)
  const canSee=mode!=='Imagem' && !video || targets.every(supportsVision)
  const generated=!!original.expected || !!pattern
  const auto=generated && manual===undefined && task===original.text
  const stats=useMemo(()=>resultsByModel(results),[results])
  const pairs=useMemo(()=>comparisons(trials,grading,revealedThrough),[trials,grading,revealedThrough])
  const tests=[...stats.values()].reduce((sum,group)=>({
    hits:sum.hits+group.hits,graded:sum.graded+group.graded,elapsed:sum.elapsed+group.elapsed
  }),{hits:0,graded:0,elapsed:0})
  const misses=tests.graded-tests.hits
  const ungraded=results.length-tests.graded
  const activeView=view==='pending' && !pairs.pending.size?'all':view
  const visible=useMemo(()=>resultList(results,pairs.different,pairs.pending,activeView),[results,activeView,pairs])
  const blindFailure=retry?.blind && retry.batch>revealedThrough
  const hiddenModels=results.some(r=>r.alias && (r.batch??Infinity)>revealedThrough) || !!blindFailure
  const custom=useMemo(()=>{
    try{return overrides(localStorage.getItem('lume.rates.1'+suffix))}
    catch{return {}}
  },[suffix])
  const costs=useMemo(()=>trialCosts(trials,custom),[trials,custom])
  const download=()=>saveJson(trialReport(results.map(row=>
    row.batch!==undefined && pairs.complete.has(row.batch)?{...row,grading}:row
  ),custom,!hiddenModels),'lume-testes.txt')
  const seconds=(ms:number)=>(ms/1000).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+' s'
  useEffect(()=>()=>stop.current?.abort(),[])
  function clearFailure(){
    if(error)fail('')
    if(retry)setRetry(undefined)
  }
  function choose(next:Mode,name?:string){
    setDraft(drafts.switch(draft,next,name))
    clearFailure()
  }
  function regenerate(difficulty=level){
    setDraft(newDraft(mode,title,difficulty))
    clearFailure()
  }
  function leave(){
    if(locked){stop.current?.abort();return}
    if(results.length || suite.length){ask(true);return}
    close()
  }
  async function runSuite(resume?:Retry){
    const requests=sends((suite.length-(resume?.taskIndex??0))*targets.length-(resume?.offset??0))
    const terms=resume?t('Apenas os envios pendentes. Pode haver cobrança.','Only pending requests. Charges may apply.','Solo los envíos pendientes. Puede haber cargos.'):
      t('Uma vez por tarefa e modelo. Os envios podem ter custo.','Once per task and model. Charges may apply.','Una vez por tarea y modelo. Puede haber cargos.')
    const heading=resume?t('Retomar bateria?','Resume suite?','¿Retomar batería?'):t('Executar bateria?','Run suite?','¿Ejecutar batería?')
    if(await confirmAction(targets.map(modelTitle).join(' · ')+'\n'+terms,requests,heading))
      await run(resume,suite)
  }
  async function run(resume?:Retry,cases?:TestCase[]){
    if(stop.current)return
    const control=new AbortController()
    stop.current=control
    const signal=control.signal
    clearFailure()
    ask(false)
    filter('all')
    let sending=resume
    // Only update the streaming text, without re-rendering every task, model and past result.
    let frame=0,pending=''
    function progress(text:string){
      pending=text
      if(!frame)frame=requestAnimationFrame(()=>{
        frame=0
        const node=preview.current
        if(!node)return
        node.hidden=false
        node.textContent=pending
      })
    }
    function resetStream(){
      cancelAnimationFrame(frame)
      frame=0;pending=''
      if(preview.current){
        preview.current.hidden=true
        preview.current.textContent=''
      }
    }
    state(t('Preparando amostra…','Preparing sample…','Preparando muestra…'))
    try {
      if(cases)checkSuite(cases,targets,resume)
      const first=resume?.taskIndex??0
      const rounds=cases?.length??(resume?1:count)
      const total=(rounds-first)*targets.length-(resume?.offset??0)
      let sent=0
      for(let index=first;index<rounds;index++){
        let round=index===first?resume:undefined
        if(cases && !round){
          const {title,text,expected}=cases[index]
          const span=t('Tarefa ','Task ','Tarea ')+(index+1)+'/'+rounds
          round=makeRound(++sequence.current,title,{text,expected,span},targets,blind)
        }
        if(!round){
          const sample=mode==='Texto'?{text:''}:await capture.current?.(signal,video && live)
          if(!sample)throw Error(t('Escolha um arquivo e aguarde a prévia.','Choose a file and wait for the preview.','Elige un archivo y espera la vista previa.'))
          const text=[task,sample.text].filter(Boolean).join('\n\n')
          if(!task)throw Error(t('Escreva uma tarefa para o modelo.','Enter a task for the model.','Escribe una tarea para el modelo.'))
          const input={...sample,text,expected:expected??(auto?sample.expected:undefined)}
          round=makeRound(++sequence.current,title,input,targets,blind)
        }
        const started=(pending:Round,key:string,alias?:string)=>{
          sending=cases?{...pending,taskIndex:index}:pending
          state(++sent+'/'+total+' · '+(alias?t('Resposta ','Response ','Respuesta ')+alias:modelTitle(key)))
        }
        for await(const result of runRound(round,signal,started,progress,(request,signal)=>
          reply({...request,promptCache:cacheByModel[request.model]},signal))){
          sending=undefined
          save(old=>[result,...old])
          resetStream()
        }
      }
    } catch(e){
      if(!signal.aborted)setRetry(sending)
      fail(signal.aborted?t('Teste interrompido. As respostas concluídas foram mantidas.','Test interrupted. Completed responses were kept.','Prueba interrumpida. Se conservaron las respuestas completas.'):e instanceof Error?e.message:t('Não foi possível concluir.','Could not finish.','No se pudo completar.'))
    } finally {
      stop.current=null
      showRef.current?.querySelector('video')?.pause()
      state('');resetStream()
    }
  }
  const column={
    hits:t('Acertos','Correct','Aciertos'),votes:t('Votos','Votes','Votos'),
    first:t('Início médio','Avg. start','Inicio medio'),time:t('Tempo médio','Avg. time','Tiempo medio')
  }
  const sends=(n:number)=>n+' '+(n===1?t('envio','request','envío'):t('envios','requests','envíos'))
  return <Dialog className="workshop lab" heading={t('Modo Teste','Test mode','Modo de prueba')} close={leave}>
    <div className="lab-nav" inert={locked}>
      {(Object.keys(tabs) as Mode[]).map(key=>{
        const Icon=tabs[key]
        return <button key={key} aria-pressed={key===mode} onClick={()=>{if(key!==mode)choose(key)}}><Icon size={17}/>{exerciseLabel(key)}</button>
      })}
    </div>
    <div className="lab-grid" ref={showRef}>
      <div className="lab-input" inert={locked} onChangeCapture={clearFailure}>
        <div className="field">
          <label htmlFor="experiment">{t('Experimento','Experiment','Experimento')}</label>
          <select id="experiment" value={title} onChange={e=>choose(mode,e.target.value)}>{exercises[mode].map(x=><option key={x} value={x}>{exerciseLabel(x)}</option>)}</select>
        </div>
        {generated && <div className="lab-level">
          <label>{t('Dificuldade ·','Difficulty ·','Dificultad ·')} {level}<input aria-label={t('Dificuldade','Difficulty','Dificultad')} type="range" min="1" max="5" value={level} onChange={e=>regenerate(Number(e.target.value))}/></label>
          <button onClick={()=>regenerate()}><RefreshCw size={15}/>{t('Nova amostra','New sample','Nueva muestra')}</button>
        </div>}
        {mode!=='Texto' && <LabMedia mode={mode} title={title} drawing={pattern} level={level} bridge={capture} key={mode} onEdit={clearFailure}
          nativeAudio={targets.every(k=>{const m=resolveModel(k);return !!m && acceptsWav(m)})}/>}
        <label className="field">{t('Tarefa','Task','Tarea')}<TextArea slot="Lab1" value={taskText} rows={mode==='Texto'?6:3} placeholder={t('Escreva o que quer testar…','Describe what you want to test…','Escribe lo que quieres probar…')} onChange={e=>{const taskText=e.target.value;setDraft(old=>({...old,taskText}))}}/></label>
        {mode==='Texto' && <small>{taskText.length.toLocaleString(locale())} {t('caracteres · ≈','characters · ≈','caracteres · ≈')} {tokens.toLocaleString(locale())} tokens</small>}
        <details><summary>{t('Gabarito local','Local answer key','Solución local')} {auto?t('· automático','· automatic','· automática'):expected?t('· ativo','· active','· activa'):generated?t('· desativado','· off','· desactivada'):''}</summary>
          <label className="field">{t('Resposta esperada','Expected answer','Respuesta esperada')}<TextArea slot="Lab2" rows={2} placeholder={t('Opcional','Optional','Opcional')} value={manual??expected??''} onChange={e=>keyIn(e.target.value)}/></label>
          {generated && task===original.text && <button type="button" className="lab-key" onClick={()=>keyIn(auto?'':undefined)}>
            {auto?t('Desativar gabarito','Disable grading','Desactivar solución'):t('Restaurar gabarito automático','Restore automatic key','Restaurar solución automática')}
          </button>}
          <small>{t('O gabarito fica no aparelho. Alterar a tarefa desativa o gabarito automático. Nas imagens geradas, ele só vale para o quadro inteiro.','The answer key stays on this device. Editing the task turns off automatic grading. Generated images are graded automatically only in full frame.','La solución queda en el dispositivo. Al editar la tarea se desactiva la solución automática. En imágenes generadas solo se aplica al cuadro completo.')}</small>
        </details>
        {mode==='Texto' && <TextSuite cases={suite} change={next=>{clearFailure();setSuite(next)}} current={{text:task,title,expected}} level={level}/>}
      </div>
      <div className="lab-output">
        <div inert={locked} className="lab-config" onChangeCapture={clearFailure}>
          <label className="field">{t('Modelo','Model','Modelo')}<select value={id} onChange={e=>{select(e.target.value);if(other===e.target.value)compare('')}}>
            {!choices.includes(id) && <option value={id} disabled>{t('Modelo indisponível','Model unavailable','Modelo no disponible')}</option>}
            {options}</select></label>
          {cacheControls(id)}
          <label className="field">{t('Comparar com','Compare with','Comparar con')}<select value={other} onChange={e=>compare(e.target.value)}>
            <option value="">{t('Sem comparação','No comparison','Sin comparación')}</option>
            {options.filter((_,i)=>choices[i]!==id)}
          </select></label>
          {other && cacheControls(other)}
          {other && <Switch title={t('Comparação às cegas','Blind comparison','Comparación a ciegas')} text={t('A e B são sorteados a cada rodada. Vote antes de revelar os modelos.','A and B are randomized each round. Vote before revealing the models.','A y B se sortean en cada ronda. Vota antes de revelar los modelos.')} on={blind} change={next=>{clearFailure();hide(next)}}/>}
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
            <button className="primary" onClick={()=>void run()} disabled={!ready||!canSee||!task}>
              <Play size={15}/>{t('Executar teste','Run test','Ejecutar prueba')}</button>}
          <small aria-live="polite">{running||sends(count*targets.length)}</small>
        </div>
        {!locked && mode==='Texto' && !!suite.length && <button className="suite-start" disabled={!ready} onClick={()=>void runSuite()}>
          <FlaskConical size={15}/>{t('Executar bateria','Run suite','Ejecutar batería')} · {sends(suite.length*targets.length)}
        </button>}
        {error && <p role="alert">{blindFailure?
          t('Um envio falhou. Revele os modelos para ver o erro.','A request failed. Reveal models to see the error.','Un envío falló. Revela los modelos para ver el error.'):error}</p>}
        {retry && <div className="lab-retry">
          <small>#{retry.batch} · {exerciseLabel(retry.title)}{retry.sample.span && ' · '+retry.sample.span}<br/>
            {retry.taskIndex!==undefined?t('Continua a partir da falha. As respostas concluídas serão mantidas.','Continue from the failure and keep completed answers.','Continúa desde el fallo y conserva las respuestas completadas.'):
              t('Só os envios pendentes desta rodada, com a amostra original. Pode haver cobrança.','Only pending requests in this round, using the original sample. Charges may apply.','Solo los envíos pendientes de esta ronda, con la muestra original. Puede haber cargos.')}</small>
          <button type="button" disabled={locked||!retryReady} onClick={()=>void (retry.taskIndex!==undefined?runSuite(retry):run(retry))}><RefreshCw size={15}/>
            {retry.taskIndex!==undefined?t('Retomar bateria','Resume suite','Retomar batería'):t('Tentar de novo','Retry','Reintentar')} · {sends(retry.order.length-retry.offset+remaining*targets.length)}</button>
        </div>}
        <pre ref={preview} hidden/>
        {!!results.length && <div className="lab-stats">
          <strong>{results.length} {results.length===1?t('resultado','result','resultado'):t('resultados','results','resultados')}</strong>
          <small aria-live="polite">{tests.graded?tests.hits+'/'+tests.graded+t(' acertos · ',' correct · ',' aciertos · '):''}{seconds(tests.elapsed/results.length)} {t('em média','on average','de media')}</small>
          {!hiddenModels && <span className="lab-cost">USD {costLabel(costs.total)}</span>}
          <button onClick={download}>{hiddenModels?t('Exportar às cegas','Blind export','Exportar a ciegas'):t('Exportar','Export','Exportar')}</button>
        </div>}
        {(tests.graded>0 || pairs.complete.size>0) && <div className="lab-grading">
          <div className="lab-filters">
          <label className="field">{t('Avaliação da sessão','Session grading','Evaluación de la sesión')}
            <select value={grading} onChange={e=>{grade(e.target.value as Grading);filter('all')}}>
              {(Object.keys(rules) as Grading[]).map(key=><option value={key} key={key}>{rules[key]()}</option>)}
            </select>
          </label>
          <label className="field">{t('Mostrar','Show','Mostrar')}
            <select value={activeView} onChange={e=>filter(e.target.value as ResultView)}>
              <option value="all">{t('Todas','All','Todas')} · {results.length}</option>
              {pairs.pending.size>0 && <option value="pending">{t('Pares sem voto','Unvoted pairs','Pares sin voto')} · {pairs.pending.size}</option>}
              {pairs.different.size>0 && <option value="pairs">{t('Pares sem equivalência','Nonmatching pairs','Pares no equivalentes')} · {pairs.different.size}</option>}
              {misses>0 && <option value="misses">{t('Só divergências','Mismatches only','Solo diferencias')} · {misses}</option>}
              {tests.hits>0 && <option value="hits">{column.hits} · {tests.hits}</option>}
              {ungraded>0 && <option value="ungraded">{t('Sem gabarito','No key','Sin solución')} · {ungraded}</option>}
            </select>
          </label>
          </div>
          <small>{t('Compara pares e corrige respostas com gabarito sem novos envios.','Compares pairs and grades keyed responses without new requests.','Compara pares y evalúa respuestas con solución sin nuevos envíos.')}
            {' '}{grading==='json'?t('Ignora a ordem das chaves. Tipos e ordem das listas contam. Use um gabarito JSON válido.','Key order is ignored. Types and list order matter. Use a valid JSON key.','Se ignora el orden de las claves. Importan los tipos y el orden de las listas. Usa una solución JSON válida.'):
            grading==='lines'?t('Linhas vazias são ignoradas. Repetições contam.','Blank lines are ignored. Duplicates count.','Se ignoran líneas vacías. Las repeticiones cuentan.'):
            grading==='exact'?t('Espaços nas extremidades são ignorados.','Leading and trailing whitespace is ignored.','Se ignoran los espacios en los extremos.'):null}
          </small>
          {pairs.complete.size>0 && <small aria-live="polite">
            {t('Pares equivalentes','Matching pairs','Pares equivalentes')} · {pairs.complete.size-pairs.different.size}/{pairs.complete.size}
            {pairs.blind.size>0 && <> · {t('Votos','Votes','Votos')} {pairs.voted}/{pairs.blind.size}</>}
          </small>}
        </div>}
        {!hiddenModels && incomplete(costs.total) && <small>{costs.total.priced?
          t('* Parcial. Há custos sem dados.','* Partial. Some costs are unavailable.','* Parcial. Faltan datos de coste.'):
          t('Sem tarifa ou consumo informado.','Rate or usage unavailable.','Sin tarifa o consumo informado.')}</small>}
        {!hiddenModels && costs.total.unknownCache && <small>{t('Cache desconhecido calculado como entrada comum.','Unknown cache priced as regular input.','Caché desconocida calculada como entrada normal.')}</small>}
        {hiddenModels && <button disabled={locked} onClick={()=>lockVotes(sequence.current)}>{t('Revelar modelos e encerrar votação','Reveal models and close voting','Revelar modelos y cerrar la votación')}</button>}
        {!hiddenModels && stats.size>1 && <details className="lab-comparison">
          <summary>{t('Por modelo','By model','Por modelo')}</summary>
          <div className="lab-cost-table" tabIndex={0}><table>
            <thead><tr><th scope="col">{t('Modelo','Model','Modelo')}</th><th scope="col">{column.hits}</th>
              {pairs.voted>0 && <th scope="col">{column.votes}</th>}
              <th scope="col">{column.first}</th><th scope="col">{column.time}</th><th scope="col">USD</th></tr></thead>
            <tbody>{[...stats].map(([key,g])=>{
              const metrics=pairs.models.get(key)!
              return <tr key={key}>
              <th scope="row">{modelTitle(key)} ({g.count})</th>
              <td data-label={column.hits}>{g.graded?g.hits+'/'+g.graded:'—'}</td>
              {pairs.voted>0 && <td data-label={column.votes}>{metrics.decisions?metrics.votes+'/'+metrics.decisions:'—'}</td>}
              <td data-label={column.first}>{metrics.starts?Math.round(metrics.firstMs/metrics.starts)+' ms':'—'}</td>
              <td data-label={column.time}>{seconds(g.elapsed/g.count)}</td>
              <td data-label="USD">{costLabel(costs.models.get(key)!)}</td>
            </tr>})}</tbody>
          </table></div>
        </details>}
        <div className="lab-trials">
          {!results.length && !running && <div className="lab-empty"><FlaskConical size={24}/><strong>{t('Resultados da sessão','Session results','Resultados de la sesión')}</strong><small>{t('Compare respostas, tempo e tokens.','Compare responses, time and tokens.','Compara respuestas, tiempo y tokens.')}</small></div>}
          {visible.map(({row:r,id},i)=><details key={id} open={i===0}>
            <summary><ChevronDown size={15}/>{r.batch!==undefined && '#'+r.batch+' · '}{r.alias?r.alias+(r.batch!==undefined && r.batch<=revealedThrough?' · '+modelTitle(r.model):''):modelTitle(r.model)}{r.match!==undefined && <b data-mismatch={!r.match||undefined}>{r.match?t('Acertou','Correct','Correcto'):t('Divergiu','Mismatch','No coincide')}</b>}</summary>
            <small>{exerciseLabel(r.title)} · {r.span && r.span+' · '}{seconds(r.elapsed)}{r.first!==undefined?t(' · início ',' · start ',' · inicio ')+Math.round(r.first)+' ms':''}
              {r.input!==undefined?' · '+r.input+t(' entrada / ',' input / ',' entrada / ')+r.output+t(' saída',' output',' salida'):''}</small>
            <pre>{r.response}</pre>
            {r.expected && <small className="lab-expected">{t('Esperado ·','Expected ·','Esperado ·')} {r.expected}</small>}
            {r.alias && r.batch!==undefined && pairs.blind.has(r.batch) && (r.batch<=revealedThrough ?
              r.vote && <strong className="lab-choice">{t('Minha escolha','My choice','Mi elección')}</strong> :
              <button className="lab-vote" aria-pressed={!!r.vote} onClick={()=>save(old=>toggleVote(old,r.batch!,r.alias!,revealedThrough))}>
              {r.vote?t('Minha escolha','My choice','Mi elección'):t('Prefiro esta resposta','I prefer this response','Prefiero esta respuesta')}</button>)}
            {r.warning && (!r.alias || r.batch!==undefined && r.batch<=revealedThrough) && <p role="alert">{r.warning}</p>}
          </details>)}
        </div>
      </div>
    </div>
    {confirm && <div className="lab-leave"><span>{suite.length?t('A bateria e os resultados ficam só nesta sessão.','The suite and results last only for this session.','La batería y los resultados solo se guardan en esta sesión.'):t('Os resultados desta sessão serão descartados.','Results from this session will be discarded.','Se descartarán los resultados de esta sesión.')}</span>
      <button onClick={()=>ask(false)}>{t('Ficar','Stay','Quedarme')}</button>
      {!!suite.length && <button onClick={()=>saveJson(suite,'lume-tests.json')}>{t('Baixar bateria','Save suite','Guardar batería')}</button>}
      {!!results.length && <button onClick={()=>{download();if(!suite.length)close()}}>{suite.length?t('Baixar resultados','Save results','Guardar resultados'):hiddenModels?t('Exportar às cegas e sair','Blind export and exit','Exportar a ciegas y salir'):t('Exportar e sair','Export and exit','Exportar y salir')}</button>}
      <button className="discard" onClick={close}>{t('Sair','Exit','Salir')}</button></div>}
  </Dialog>
}
