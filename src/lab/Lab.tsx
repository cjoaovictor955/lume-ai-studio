import {t,locale} from '../ui/i18n.ts'
import {useEffect,useMemo,useRef,useState} from 'react'
import {AudioLines,ChevronDown,FlaskConical,Image,Play,RefreshCw,Square,Text,Video} from 'lucide-react'
import {Dialog,Switch} from '../ui/common.tsx'
import {estimate,modelTitle,type Keys} from '../chat/chat.ts'
import {resolveModel,acceptsWav,models} from '../../shared/models.ts'
import {profiles} from '../models/connections.ts'
import {answerKey,exerciseLabel,challenge,exercises,compareSample,comparisons,gradeTrial,resultsByModel,supportsVision,toggleVote,trialCosts,trialReport,type Grading,type Mode,type Trial} from './experiments.ts'
import {costLabel,incomplete,overrides} from '../usage/pricing.ts'
import {LabMedia,type Capture} from './LabMedia.tsx'
import './lab.css'

const tabs={Texto:Text,Imagem:Image,Áudio:AudioLines,Vídeo:Video}
const rules={
  exact:()=>t('Exata','Exact','Exacta'),
  flexible:()=>t('Ignorar maiúsculas e espaços extras','Ignore case and extra spaces','Ignorar mayúsculas y espacios extra'),
  json:()=>t('Estrutura JSON','JSON structure','Estructura JSON'),
  lines:()=>t('Linhas em qualquer ordem','Lines in any order','Líneas en cualquier orden'),
} as const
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
  const [original,setOriginal]=useState(()=>challenge(title,level))
  const [taskText,edit]=useState(original.text)
  const [manual,keyIn]=useState<string>()
  const expected=useMemo(()=>answerKey(taskText,original.text,manual,original.expected),[taskText,original,manual])
  const task=useMemo(()=>taskText.trim(),[taskText])
  const tokens=useMemo(()=>estimate(task),[task])
  const [id,select]=useState(initial),[other,compare]=useState('')
  const [running,state]=useState(''),[count,repeat]=useState(1),[live,follow]=useState(false)
  const [error,fail]=useState('')
  const preview=useRef<HTMLPreElement>(null)
  const [blindFailure,hideFailure]=useState(false)
  const [trials,save]=useState<Trial[]>([])
  const [grading,grade]=useState<Grading>('exact')
  const [view,filter]=useState<'all'|'misses'|'pairs'>('all')
  const results=useMemo(()=>trials.map(row=>gradeTrial(row,grading)),[trials,grading])
  const capture=useRef<Capture|null>(null),stop=useRef<AbortController|null>(null)
  const [blind,hide]=useState(false),[revealed,reveal]=useState(false)
  const [revealedThrough,lockVotes]=useState(0)
  const sequence=useRef(0)
  const [confirm,ask]=useState(false)
  const showRef=useRef<HTMLDivElement>(null)
  const trialRef=useRef<HTMLDivElement>(null)
  const video=mode==='Vídeo'
  const locked=!!running
  const choices=useMemo(()=>[...new Set([initial,...profiles().filter(p=>p.kind==='chat').map(p=>p.id),...models.map(m=>m.id)])]
    .filter(key=>{
      const m=resolveModel(key)
      return m && !m.picture && !m.unavailable
    }),[initial])
  const options=useMemo(()=>choices.map(k=><option key={k} value={k}>{modelTitle(k)}</option>),[choices])
  const targets=other?[id,other]:[id]
  const ready=targets.every(key=>{
    const m=resolveModel(key)
    return m && !m.picture && !m.unavailable && (m.provider==='studio'||access[m.provider])
  })
  const canSee=mode!=='Imagem' && !video || targets.every(supportsVision)
  const generated=mode==='Texto' && !['Personalizado','Leitura crítica'].includes(title) ||
    mode==='Imagem' && ['Código minúsculo','Contar formas'].includes(title)
  const auto=generated && manual===undefined && task===original.text
  const stats=useMemo(()=>resultsByModel(results),[results])
  const pairs=useMemo(()=>comparisons(trials,grading),[trials,grading])
  const tests=[...stats.values()].reduce((sum,group)=>({
    hits:sum.hits+group.hits,graded:sum.graded+group.graded,elapsed:sum.elapsed+group.elapsed
  }),{hits:0,graded:0,elapsed:0})
  const misses=tests.graded-tests.hits
  const filtered=view==='misses' && misses>0
  const differences=view==='pairs' && pairs.different.size>0
  const visible=useMemo(()=>results.map((row,i)=>({row,id:results.length-i}))
    .filter(({row})=>differences ? row.batch!==undefined && pairs.different.has(row.batch)
      : !filtered || row.match===false),[results,filtered,differences,pairs])
  const hiddenModels=(results.some(r=>r.alias) || !!error && blindFailure) && !revealed
  const custom=useMemo(()=>{
    try{return overrides(localStorage.getItem('lume.rates.1'+suffix))}
    catch{return {}}
  },[suffix])
  const costs=useMemo(()=>trialCosts(trials,custom),[trials,custom])
  const download=()=>report(trialReport(results.map(row=>
    row.batch!==undefined && pairs.complete.has(row.batch)?{...row,grading}:row
  ),custom,revealed))
  const seconds=(ms:number)=>(ms/1000).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+' s'
  useEffect(()=>()=>stop.current?.abort(),[])
  function choose(next:Mode,name:string,difficulty=level){
    const sample=challenge(name,difficulty)
    change(next);pick(name);scale(difficulty);setOriginal(sample);edit(sample.text);keyIn(undefined);roll(v=>v+1);fail('')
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
    filter('all')
    const pair=other && blind
    let sending=false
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
    hideFailure(false)
    if(pair)reveal(false)
    state(t('Preparando amostra…','Preparing sample…','Preparando muestra…'))
    try {
      for(let index=0;index<count;index++){
        const sample=mode==='Texto'?{text:''}:await capture.current?.(signal,video && live)
        if(!sample)throw Error(t('Escolha um arquivo e aguarde a prévia.','Choose a file and wait for the preview.','Elige un archivo y espera la vista previa.'))
        const text=[task,sample.text].filter(Boolean).join('\n\n')
        if(!task)throw Error(t('Escreva uma tarefa para o modelo.','Enter a task for the model.','Escribe una tarea para el modelo.'))
        const batch=++sequence.current
        const order=pair && Math.random()<.5?[other,id]:targets
        const aliasFor=(key:string)=>pair?(key===order[0]?'A':'B'):undefined
        const started=(key:string)=>{
          sending=true
          const alias=aliasFor(key)
          state((index+1)+'/'+count+' · '+(alias?t('Resposta ','Response ','Respuesta ')+alias:modelTitle(key)))
        }
        const input={...sample,text,expected:expected??(auto?sample.expected:undefined)}
        for await(const result of compareSample(order,title,input,signal,started,progress)){
          sending=false
          save(old=>[{...result,batch,alias:aliasFor(result.model)},...old])
          resetStream()
        }
      }
    } catch(e){
      hideFailure(!!pair && sending && !signal.aborted)
      fail(signal.aborted?t('Teste interrompido. As respostas concluídas foram mantidas.','Test interrupted. Completed responses were kept.','Prueba interrumpida. Se conservaron las respuestas completas.'):e instanceof Error?e.message:t('Não foi possível concluir.','Could not finish.','No se pudo completar.'))
    } finally {
      stop.current=null
      showRef.current?.querySelector('video')?.pause()
      state('');resetStream()
      requestAnimationFrame(()=>{
        if(trialRef.current)trialRef.current.scrollTop=0
        const alert=showRef.current?.querySelector('.lab-output > [role=alert]')
        const result=trialRef.current?.querySelector('details')
        ;(alert??result)?.scrollIntoView({block:'nearest'})
      })
    }
  }
  const column={
    hits:t('Acertos','Correct','Aciertos'),votes:t('Votos','Votes','Votos'),
    first:t('Início médio','Avg. start','Inicio medio'),time:t('Tempo médio','Avg. time','Tiempo medio')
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
          nativeAudio={targets.every(k=>{const m=resolveModel(k);return !!m && acceptsWav(m)})}/>}
        <label className="field">{t('Tarefa','Task','Tarea')}<textarea value={taskText} rows={mode==='Texto'?6:3} placeholder={t('Escreva o que quer testar…','Describe what you want to test…','Escribe lo que quieres probar…')} onChange={e=>edit(e.target.value)}/></label>
        {mode==='Texto' && <small>{taskText.length.toLocaleString(locale())} {t('caracteres · ≈','characters · ≈','caracteres · ≈')} {tokens.toLocaleString(locale())} tokens</small>}
        <details><summary>{t('Gabarito local','Local answer key','Solución local')} {auto?t('· automático','· automatic','· automática'):expected?t('· ativo','· active','· activa'):generated?t('· desativado','· off','· desactivada'):''}</summary>
          <label className="field">{t('Resposta esperada','Expected answer','Respuesta esperada')}<textarea rows={2} placeholder={t('Opcional','Optional','Opcional')} value={manual??expected??''} onChange={e=>keyIn(e.target.value)}/></label>
          {generated && task===original.text && <button type="button" className="lab-key" onClick={()=>keyIn(auto?'':undefined)}>
            {auto?t('Desativar gabarito','Disable grading','Desactivar solución'):t('Restaurar gabarito automático','Restore automatic key','Restaurar solución automática')}
          </button>}
          <small>{t('O gabarito fica no aparelho. Alterar a tarefa desativa o gabarito automático. Nas imagens geradas, ele só vale para o quadro inteiro.','The answer key stays on this device. Editing the task turns off automatic grading. Generated images are graded automatically only in full frame.','La solución queda en el dispositivo. Al editar la tarea se desactiva la solución automática. En imágenes generadas solo se aplica al cuadro completo.')}</small>
        </details>
      </div>
      <div className="lab-output">
        <div inert={locked} className="lab-config">
          <label className="field">{t('Modelo','Model','Modelo')}<select value={id} onChange={e=>{select(e.target.value);if(other===e.target.value)compare('')}}>
            {!choices.includes(id) && <option value={id} disabled>{t('Modelo indisponível','Model unavailable','Modelo no disponible')}</option>}
            {options}</select></label>
          <label className="field">{t('Comparar com','Compare with','Comparar con')}<select value={other} onChange={e=>compare(e.target.value)}>
            <option value="">{t('Sem comparação','No comparison','Sin comparación')}</option>
            {options.filter((_,i)=>choices[i]!==id)}
          </select></label>
          {other && <Switch title={t('Comparação às cegas','Blind comparison','Comparación a ciegas')} text={t('A e B são sorteados a cada rodada. Vote antes de revelar os modelos.','A and B are randomized each round. Vote before revealing the models.','A y B se sortean en cada ronda. Vota antes de revelar los modelos.')} on={blind} change={hide}/>}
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
          <small aria-live="polite">{running||((count*targets.length)+' '+(count*targets.length===1?t('envio','request','envío'):t('envios','requests','envíos')))}</small>
        </div>
        {error && <p role="alert">{hiddenModels && blindFailure?
          t('Um envio falhou. Revele os modelos para ver o erro.','A request failed. Reveal models to see the error.','Un envío falló. Revela los modelos para ver el error.'):error}</p>}
        <pre ref={preview} hidden/>
        {!!results.length && <div className="lab-stats">
          <strong>{results.length} {results.length===1?t('resultado','result','resultado'):t('resultados','results','resultados')}</strong>
          <small aria-live="polite">{tests.graded?tests.hits+'/'+tests.graded+t(' acertos · ',' correct · ',' aciertos · '):''}{seconds(tests.elapsed/results.length)} {t('em média','on average','de media')}</small>
          {!hiddenModels && <span className="lab-cost">USD {costLabel(costs.total)}</span>}
          <button onClick={download}>{hiddenModels?t('Exportar às cegas','Blind export','Exportar a ciegas'):t('Exportar','Export','Exportar')}</button>
        </div>}
        {(tests.graded>0 || pairs.complete.size>0) && <div className="lab-grading">
          <label className="field">{t('Avaliação da sessão','Session grading','Evaluación de la sesión')}
            <select value={grading} onChange={e=>{grade(e.target.value as Grading);filter('all')}}>
              {(Object.keys(rules) as Grading[]).map(key=><option value={key} key={key}>{rules[key]()}</option>)}
            </select>
          </label>
          <small>{t('Compara pares e corrige respostas com gabarito sem novos envios.','Compares pairs and grades keyed responses without new requests.','Compara pares y evalúa respuestas con solución sin nuevos envíos.')}
            {' '}{grading==='json'?t('Ignora a ordem das chaves. Tipos e ordem das listas contam. Use um gabarito JSON válido.','Key order is ignored. Types and list order matter. Use a valid JSON key.','Se ignora el orden de las claves. Importan los tipos y el orden de las listas. Usa una solución JSON válida.'):
            grading==='lines'?t('Linhas vazias são ignoradas. Repetições contam.','Blank lines are ignored. Duplicates count.','Se ignoran líneas vacías. Las repeticiones cuentan.'):
            grading==='exact'?t('Espaços nas extremidades são ignorados.','Leading and trailing whitespace is ignored.','Se ignoran los espacios en los extremos.'):null}
          </small>
          {pairs.complete.size>0 && <small aria-live="polite">
            {t('Pares equivalentes','Matching pairs','Pares equivalentes')} · {pairs.complete.size-pairs.different.size}/{pairs.complete.size}
            {pairs.blind.size>0 && <> · {t('Votos','Votes','Votos')} {pairs.voted}/{pairs.blind.size}</>}
          </small>}
          {pairs.different.size>0 && <button type="button" aria-pressed={differences} onClick={()=>filter(differences?'all':'pairs')}>
            {differences?t('Ver todas','Show all','Ver todas'):t('Pares sem equivalência','Nonmatching pairs','Pares no equivalentes')} · {differences?results.length:pairs.different.size}
          </button>}
          {misses>0 && <button type="button" aria-pressed={filtered} onClick={()=>filter(filtered?'all':'misses')}>
            {filtered?t('Ver todas','Show all','Ver todas'):t('Só divergências','Mismatches only','Solo diferencias')} · {filtered?results.length:misses}
          </button>}
        </div>}
        {!hiddenModels && incomplete(costs.total) && <small>{costs.total.priced?
          t('* Parcial. Há custos sem dados.','* Partial. Some costs are unavailable.','* Parcial. Faltan datos de coste.'):
          t('Sem tarifa ou consumo informado.','Rate or usage unavailable.','Sin tarifa o consumo informado.')}</small>}
        {!hiddenModels && costs.total.unknownCache && <small>{t('Cache desconhecido calculado como entrada comum.','Unknown cache priced as regular input.','Caché desconocida calculada como entrada normal.')}</small>}
        {hiddenModels && <button disabled={locked} onClick={()=>{lockVotes(sequence.current);reveal(true)}}>{t('Revelar modelos e encerrar votação','Reveal models and close voting','Revelar modelos y cerrar la votación')}</button>}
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
        <div className="lab-trials" ref={trialRef}>
          {!results.length && !running && <div className="lab-empty"><FlaskConical size={24}/><strong>{t('Resultados da sessão','Session results','Resultados de la sesión')}</strong><small>{t('Compare respostas, tempo e tokens.','Compare responses, time and tokens.','Compara respuestas, tiempo y tokens.')}</small></div>}
          {visible.map(({row:r,id},i)=><details key={id} open={i===0}>
            <summary><ChevronDown size={15}/>{r.batch!==undefined && (r.alias || pairs.complete.has(r.batch)) && '#'+r.batch+' · '}{r.alias?r.alias+(revealed?' · '+modelTitle(r.model):''):modelTitle(r.model)}{r.match!==undefined && <b data-mismatch={!r.match||undefined}>{r.match?t('Acertou','Correct','Correcto'):t('Divergiu','Mismatch','No coincide')}</b>}</summary>
            <small>{exerciseLabel(r.title)} · {r.span && r.span+' · '}{seconds(r.elapsed)}{r.first!==undefined?t(' · início ',' · start ',' · inicio ')+Math.round(r.first)+' ms':''}
              {r.input!==undefined?' · '+r.input+t(' entrada / ',' input / ',' entrada / ')+r.output+t(' saída',' output',' salida'):''}</small>
            <pre>{r.response}</pre>
            {r.expected && <small className="lab-expected">{t('Esperado ·','Expected ·','Esperado ·')} {r.expected}</small>}
            {r.alias && r.batch!==undefined && pairs.blind.has(r.batch) && (r.batch<=revealedThrough ?
              r.vote && <strong className="lab-choice">{t('Minha escolha','My choice','Mi elección')}</strong> :
              <button className="lab-vote" aria-pressed={!!r.vote} onClick={()=>save(old=>toggleVote(old,r.batch!,r.alias!,revealedThrough))}>
              {r.vote?t('Minha escolha','My choice','Mi elección'):t('Prefiro esta resposta','I prefer this response','Prefiero esta respuesta')}</button>)}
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
