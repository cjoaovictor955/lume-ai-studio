import {TextArea,PanelGrip} from '../ui/PanelGrip.tsx'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Guide,Starters} from './CodeStart.tsx'
import {BriefcaseBusiness,SquareTerminal,FileText,ListPlus,ArrowUp,ArrowDown,Braces,CheckCheck,History,Library,Plus,Users,Play,Square,SlidersHorizontal,X} from 'lucide-react'
import {engines,resolveModel} from '../../shared/models.ts'
import type {Settings} from '../../shared/types.ts'
import type {Folder} from '../history/versions.ts'
import type {Keys} from '../chat/chat.ts'
import {profiles} from '../models/connections.ts'
import {ask} from '../ui/interface.ts'
import {t} from '../ui/i18n.ts'
import type {Overrides} from '../usage/pricing.ts'
import type {Agent} from '../vcs/vcsHistory.ts'
import type {Desk} from './desks.ts'
import {member,schedule,prepareTeam,execute,type Mode,type Team,type Member,type Report} from './team.ts'
import {teamProgress} from './progress.ts'
import {AgentPanel} from './AgentPanel.tsx'
import {Explorer} from './Explorer.tsx'
import {SkillLibrary} from './SkillLibrary.tsx'
import {useProjectActions} from './ProjectActions.tsx'
import type {DeskDrive} from './DeskCloud.tsx'
import {Results} from './Results.tsx'

type Props={
  mode:Mode,suffix:string,agents:Agent[],defaults:Settings,project?:Folder,access:Keys,rates:Overrides,
  keys:()=>void,workshop:()=>void,busy:boolean,lock:(busy:boolean)=>void,send:(text:string)=>void,
  data:Desk,change:(data:Desk)=>void,drive:DeskDrive,protect:(value:boolean|'source')=>void,markNative:(pending:boolean)=>void
}
type Tab='board'|'files'|'team'|'skills'|'runs'

export function Workspace({mode,suffix,agents,defaults,project,access,rates,keys,workshop,busy,lock,send,data,change,drive,protect,markNative}:Props){
  const code=mode==='code'
  const [tab,open]=useState<Tab>(code?'files':'board')
  const [show,toggle]=useState(false)
  const [media]=useState(()=>matchMedia('(max-width:820px)'))
  const [compact,resize]=useState(media.matches)
  useEffect(()=>{
    const update=()=>resize(media.matches)
    media.addEventListener('change',update)
    return ()=>media.removeEventListener('change',update)
  },[media])
  const panelVisible=!compact||show
  const [selected,select]=useState(0)
  const [temporary,attach]=useState<string[]>([])
  const saved=data.excerpts??[]
  const files=[...saved,...temporary.filter(text=>!saved.includes(text))]
  const pc=useProjectActions(true,busy,addFile)
  const [input,type]=useState('')
  const [sourceDraft,composeSource]=useState('')
  const [issue,error]=useState('')
  const [report,display]=useState<Report>()
  const active=useRef<AbortController|undefined>(undefined)
  const form=useRef<HTMLTextAreaElement>(null)
  const nav=useRef<HTMLDivElement>(null)
  const stage=useRef<HTMLDivElement>(null)
  const pendingFocus=useRef<'back'|'form'|'report'|null>(null)
  // Move focus with the panel commit. A queued animation frame can steal
  // focus back from the user's next tap or keypress.
  useLayoutEffect(()=>{
    const target=pendingFocus.current
    pendingFocus.current=null
    if(target==='back')nav.current?.querySelector<HTMLButtonElement>('.desk-back')?.focus()
    if(target==='form')form.current?.focus()
    if(target==='report'){
      const result=stage.current?.querySelector<HTMLElement>('.desk-report')
      result?.focus({preventScroll:true})
      result?.scrollIntoView({block:'start'})
    }
  },[show,tab,report])
  const {team,task,tasks,history}=data
  const {members,strategy,rounds,parallel,cap}=team
  const m=members[selected]
  const unsavedSource=!code&&(!!sourceDraft.trim()||temporary.length>0)
  const transient=pc.pending||!!pc.prompt||!!temporary.length||!!input
  useLayoutEffect(()=>{
    protect(unsavedSource?'source':transient)
    markNative(pc.pending)
    return ()=>{protect(false);markNative(false)}
  },[protect,markNative,pc.pending,transient,unsavedSource])
  const notes=project?.project?.notes
  const total=members.length*rounds
  const setTeam=(patch:Partial<Team>)=>change({...data,team:{...team,...patch}})
  const edit=(v:Member)=>setTeam({members:members.map(item=>item.id===m.id?v:item)})
  const go=(target:Tab)=>{
    open(target);toggle(true)
    if(nav.current)nav.current.scrollTop=0
    if(compact&&!show)pendingFocus.current='back'
  }
  const focus=()=>{
    if(!show){form.current?.focus();return}
    pendingFocus.current='form'
    toggle(false)
  }
  const configure=(i:number)=>{select(i);go('team')}
  function move(offset:number){
    const order=members.slice()
    order.splice(selected,1)
    order.splice(selected+offset,0,m)
    select(selected+offset);setTeam({members:order})
  }
  function add(){
    setTeam({members:[...members,member(t('Agente ','Agent ','Agente ')+(members.length+1),defaults)]})
    configure(members.length)
  }
  function template(){
    const roles=code?[
      t('Arquitetura','Architecture','Arquitectura'),t('Implementação','Implementation','Implementación'),t('Revisão','Review','Revisión')]:
      [t('Síntese','Synthesis','Síntesis'),t('Pesquisa','Research','Investigación'),t('Contraponto','Critique','Contrapunto')]
    const prompts=code?[
      t('Planeje a mudança e os testes.','Plan the change and tests.','Planifica el cambio y las pruebas.'),
      t('Proponha um patch baseado no plano.','Propose a patch based on the plan.','Propón un parche basado en el plan.'),
      t('Revise a proposta e entregue o patch corrigido.','Review the proposal and return a corrected patch.','Revisa la propuesta y entrega el parche corregido.')]:
      [t('Concilie as propostas e dê uma recomendação.','Reconcile the proposals and recommend a course of action.','Concilia las propuestas y haz una recomendación.'),
      t('Levante fatos, alternativas e incertezas.','Identify facts, alternatives and uncertainties.','Identifica hechos, alternativas e incertidumbres.'),
      t('Encontre riscos e teste as premissas.','Look for risks and challenge assumptions.','Busca riesgos y cuestiona las premisas.')]
    const order=roles.map((name,i)=>i===0?{...m,mission:[m.mission,prompts[0]].filter(Boolean).join('\n')}:{...member(name,defaults),mission:prompts[i]})
    setTeam({members:order,strategy:code?1:2,cap:Math.max(cap,3*rounds)})
    configure(0)
  }
  useEffect(()=>()=>{active.current?.abort();teamProgress(0,0)},[])
  useEffect(()=>{
    if(!busy&&!unsavedSource)return
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[busy,unsavedSource])
  const start=t('Executar','Run','Ejecutar')
  async function run(){
    if(active.current||pc.pending)return
    // A desktop panel must not cover Stop if the window narrows mid-run.
    toggle(false)
    error('')
    const controller=new AbortController()
    active.current=controller
    lock(true)
    let success=false
    try{
      schedule(team).free()
      const assignment={task,notes:data.notes&&notes?notes:'',context:[files.join('\n\n'),pc.prompt].filter(Boolean).join('\n\n')}
      const participants=prepareTeam(team,assignment,suffix)
      const routes=participants.map(({s,agent,name})=>{
        const profile=s.provider==='studio'?profiles().find(p=>p.id===s.model):undefined
        if(!profile&&!access[s.provider])throw Error(t('Configure a conexão de ','Configure the connection for ','Configura la conexión de ')+engines[s.provider])
        return [name,profile?.base??engines[s.provider],resolveModel(s.model)?.label,agent?.name].filter(Boolean).join(' · ')
      })
      const approved=await ask([routes.join('\n'),
        t('A equipe recebe a tarefa e os trechos selecionados. As respostas podem passar entre provedores. Cada VCS pode usar seus documentos e ferramentas autorizadas.',
          'The team receives your task and selections. Answers may pass between providers. Each VCS can use its documents and authorized tools.',
          'El equipo recibe la tarea y los fragmentos. Las respuestas pueden pasar entre proveedores. Cada VCS puede usar sus documentos y herramientas autorizadas.'),
        (assignment.notes?t('Com notas do projeto · ','With project notes · ','Con notas del proyecto · '):'')+
          files.length+t(' trechos · até ',' excerpts · up to ',' fragmentos · hasta ')+cap+t(' chamadas ao modelo. Pode haver cobrança.',' model calls. Charges may apply.',' llamadas al modelo. Puede haber cargos.')
      ].join('\n\n'),start,t('Confirmar envio','Confirm submission','Confirmar envío'))
      if(!approved||controller.signal.aborted)return
      pc.begin()
      display(undefined)
      teamProgress(0,total)
      let completed=0
      const result=await execute(team,assignment,suffix,participants,controller.signal,snapshot=>{
        display(snapshot)
        const count=snapshot.rows.filter(row=>row.status==='done').length
        if(count!==completed&&count<total)teamProgress(count,total)
        completed=count
      })
      success=result.rows.every(row=>row.status==='done')
      change({...data,history:[result,...history].slice(0,20)})
      if(!controller.signal.aborted)pc.accept(result)
      display(result)
    }catch(e){error(e instanceof Error?e.message:String(e))}
    finally{
      teamProgress(success?total:0,success?total:0)
      lock(false)
      active.current=undefined
    }
  }

  const tabs=[
    ['board',CheckCheck,t('Tarefas','Tasks','Tareas')],['files',Braces,t('Arquivos','Files','Archivos')],
    ['team',Users,t('Agentes','Agents','Agentes')],['skills',Library,'Skills'],['runs',History,t('Histórico','History','Historial')]
  ] as const
  const panels=code?[tabs[1],tabs[2],tabs[3],tabs[0],tabs[4]]:tabs
  const pending=tasks.filter(item=>!item.done)
  const lines=pending.length?new Set(task.split('\n')):undefined
  const missing=pending.filter(item=>!lines?.has('- '+item.text)&&!lines?.has(item.text))
  const list=missing.map(item=>'- '+item.text).join('\n')
  const starters=(!code||!task)&&!report&&!busy&&<Starters code={code} write={text=>{
    if(!task.includes(text))change({...data,task:[task,text].filter(Boolean).join('\n\n')})
    focus()
  }}/>
  const board=t('Tarefas','Tasks','Tareas')
  const strategies=[t('Em paralelo','Parallel','En paralelo'),t('Em sequência','Sequential','En secuencia'),t('Com síntese','Synthesis','Con síntesis')]
  const agentSwitch=<div className="desk-line">
    <select aria-label={t('Agente ativo','Active agent','Agente activo')} value={selected} onChange={e=>select(+e.target.value)}>
      {members.map((v,i)=><option key={v.id} value={i}>{i+1} · {v.name}</option>)}
    </select>
    <button disabled={members.length>=8} onClick={add} aria-label={t('Adicionar agente','Add agent','Añadir agente')}><Plus size={18}/></button>
  </div>
  function excerptTitle(file:string){
    const title=file.slice(0,101).split('\n',1)[0]
    return title.length>100?title.slice(0,100)+'…':title||t('Referência','Reference','Referencia')
  }
  function addFile(text:string){
    if(active.current)return
    if(!saved.includes(text))attach(old=>old.includes(text)?old:[...old,text])
  }
  async function saveExcerpt(file:string){
    if(saved.reduce((n,text)=>n+text.length,file.length)>250000){
      error(t('Os trechos salvos podem somar até 250.000 caracteres.','Saved excerpts can total up to 250,000 characters.','Los fragmentos guardados pueden sumar hasta 250.000 caracteres.'))
      return
    }
    if(!await ask(t('O trecho ficará no projeto e poderá ser enviado ao Google Drive. Confira se não contém segredos.',
      'This excerpt will stay in the project and can be uploaded to Google Drive. Check it for secrets.',
      'El fragmento se guardará en el proyecto y podrá enviarse a Google Drive. Comprueba que no contenga secretos.'),
      t('Salvar trecho','Save excerpt','Guardar fragmento')))return
    change({...data,excerpts:[...saved,file]})
    attach(old=>old.filter(text=>text!==file))
  }
  function removeFile(file:string){
    if(saved.includes(file))change({...data,excerpts:saved.filter(text=>text!==file)})
    attach(old=>old.filter(text=>text!==file))
  }
  return <div className="desk-body" data-open={show}>
    <div className="desk-side" inert={busy} onKeyDown={e=>{
      if(compact&&show&&e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&!document.querySelector('dialog[open]')){
        e.preventDefault()
        focus()
      }
    }}>
      <PanelGrip kind="sidebar" slot={mode+suffix}/>
      <nav aria-label={t('Painéis','Panels','Paneles')}>
        {panels.map(([value,Icon,label])=><button key={value} aria-pressed={panelVisible&&tab===value} onClick={()=>go(value)}><Icon size={17}/>{label}</button>)}
      </nav>
      <div className="desk-pages" ref={nav}>
        <button className="desk-back" onClick={focus}><X size={16}/>{t('Voltar à tarefa','Back to task','Volver a la tarea')}</button>
        <div hidden={tab!=='files'}>
          {!code&&<section className="work-sources">
            <strong>{t('Fontes da entrega','Sources for this deliverable','Fuentes de la entrega')}</strong>
            <small>{t('Inclua referências no pedido. Só os trechos que você salvar ficam no projeto.',
              'Add references to the request. Only excerpts you save stay in the project.',
              'Incluye referencias en la solicitud. Solo los fragmentos guardados quedan en el proyecto.')}</small>
            {files.map((file,i)=><details key={i}><summary>{excerptTitle(file)}</summary><pre>{file}</pre></details>)}
            {notes&&data.notes&&<details><summary>{t('Notas do projeto','Project notes','Notas del proyecto')}</summary><pre>{notes}</pre></details>}
            <label>{t('Colar texto','Paste text','Pegar texto')}
              <TextArea slot="WorkSource" rows={4} value={sourceDraft} onChange={e=>composeSource(e.target.value)}
                placeholder={t('Ata de reunião, briefing, pesquisa…','Meeting notes, brief, research…','Acta, resumen, investigación…')}/>
            </label>
            <button disabled={!sourceDraft.trim()} onClick={()=>{
              addFile(sourceDraft)
              composeSource('');focus()
            }}><Plus size={16}/>{t('Incluir fonte','Add source','Añadir fuente')}</button>
          </section>}
          <Explorer onContext={addFile} work={!code}/>
          {!!files.length&&<button className="plain" onClick={focus}>{t('Trechos na tarefa','Task excerpts','Fragmentos en la tarea')} · {files.length}</button>}
        </div>
        {tab==='team'&&<>
          {agentSwitch}
          <div className="desk-actions">
            <button aria-label={t('Mover para cima','Move up','Subir')} disabled={!selected} onClick={()=>move(-1)}><ArrowUp size={15}/></button>
            <button aria-label={t('Mover para baixo','Move down','Bajar')} disabled={selected===members.length-1} onClick={()=>move(1)}><ArrowDown size={15}/></button>
            <button disabled={members.length===1} onClick={async()=>{
              if(!await ask(t('Remover este agente da equipe?','Remove this agent from the team?','¿Quitar este agente del equipo?')))return
              select(0);setTeam({members:members.filter(v=>v.id!==m.id)})
            }}>{t('Remover','Remove','Quitar')}</button>
          </div>
          <AgentPanel key={m.id} value={m} others={members} access={access} agents={agents} rates={rates} update={edit} skills={()=>go('skills')} workshop={workshop}/>
        </>}
        {tab==='skills'&&<>{agentSwitch}<SkillLibrary key={m.id} suffix={suffix} selected={m.skills} onChange={skills=>edit({...m,skills})}/></>}
        {tab==='board'&&<div className="desk-board">
          <div className="board-progress">
            <strong>{board}</strong><span>{tasks.length-pending.length} / {tasks.length}</span>
            <progress value={tasks.length-pending.length} max={tasks.length||1} aria-label={board}/>
          </div>
          <form className="desk-line" onSubmit={e=>{
            e.preventDefault()
            if(!input.trim())return
            change({...data,tasks:[...tasks,{id:crypto.randomUUID(),text:input.trim(),done:false}]});type('')
          }}>
            <input value={input} placeholder={t('Nova tarefa','New task','Nueva tarea')} aria-label={t('Nova tarefa','New task','Nueva tarea')} onChange={e=>type(e.target.value)}/>
            <button aria-label={t('Adicionar tarefa','Add task','Añadir tarea')} disabled={!input.trim()}><Plus size={18}/></button>
          </form>
          {tasks.map(item=><div className="desk-line" key={item.id}>
            <input aria-label={item.text} type="checkbox" checked={item.done} onChange={()=>change({...data,tasks:tasks.map(v=>v.id===item.id?{...item,done:!v.done}:v)})}/>
            <button className="desk-item" onClick={()=>{change({...data,task:[task,item.text].filter(Boolean).join('\n')});focus()}}>{item.text}</button>
            <button aria-label={t('Excluir tarefa','Delete task','Eliminar tarea')} onClick={async()=>{
              if(await ask(t('Excluir a tarefa?','Delete task?','¿Eliminar la tarea?')))change({...data,tasks:tasks.filter(v=>v.id!==item.id)})
            }}><X size={15}/></button>
          </div>)}
          {pending.length>0&&<button className="board-insert" disabled={!list} onClick={()=>{
            change({...data,task:[task,list].filter(Boolean).join('\n\n')})
            focus()
          }}><ListPlus size={17}/>{list?t('Incluir pendências','Include open tasks','Incluir pendientes')+' · '+missing.length:
            t('Pendências incluídas','Open tasks included','Pendientes incluidas')}</button>}
          <small>{t('Toque em uma tarefa para adicioná-la ao pedido.','Select a task to add it to the request.','Elige una tarea para añadirla a la solicitud.')}</small>
        </div>}
        {tab==='runs'&&<div className="desk-board">
          <strong>{code?t('Execuções','Runs','Ejecuciones'):t('Entregas','Deliverables','Entregas')}</strong>
          {!history.length&&<p className="desk-empty"><History size={23}/>{t('Os resultados aparecerão aqui após a primeira execução.','Results will appear here after the first run.','Los resultados aparecerán aquí tras la primera ejecución.')}</p>}
          <small>{t('Últimas 20 execuções, por projeto e modo.','Last 20 runs, by project and mode.','Últimas 20 ejecuciones, por proyecto y modo.')}</small>
          {history.map(r=><button key={r.created} aria-pressed={report?.created===r.created} onClick={()=>{
            pendingFocus.current='report'
            display(r);toggle(false)
          }}>
            {r.task.slice(0,120)}<small>{new Date(r.created).toLocaleString()}</small></button>)}
        </div>}
      </div>
    </div>
    <div className="desk-stage" ref={stage}>
      <div className="desk-page">
        <div className="desk-intro">
          <div className="desk-line">
            <small>{code?<SquareTerminal size={17}/>:<BriefcaseBusiness size={17}/>}{code?'Code':'Work'}{project?' / '+project.name:''}</small>
            <Guide code={code} show={go}/>
          </div>
          <h1>{code?t('O que vamos construir?','What shall we build?','¿Qué vamos a construir?'):t('Qual é a próxima entrega?','What’s the next deliverable?','¿Cuál es la próxima entrega?')}</h1>
        </div>
        {!code&&<nav className="work-overview" aria-label={t('Visão geral','Overview','Resumen')} inert={busy}>
          <button onClick={()=>go('board')}><CheckCheck size={16}/>{board}<b>{tasks.length-pending.length}/{tasks.length}</b></button>
          <button onClick={()=>go('files')}><FileText size={16}/>{t('Fontes','Sources','Fuentes')}<b>{files.length+Number(!!(notes&&data.notes))}</b></button>
          <button onClick={()=>go('runs')}><History size={16}/>{t('Entregas','Deliverables','Entregas')}<b>{history.length}</b></button>
        </nav>}
        {!code&&starters}
        <div className="desk-request">
          <TextArea slot="Workspace1" ref={form} aria-label={t('Pedido','Request','Solicitud')} value={task} disabled={busy} rows={3}
            placeholder={code?t('Descreva a mudança e inclua os trechos relevantes…','Describe the change and include relevant excerpts…','Describe el cambio e incluye fragmentos relevantes…'):t('Descreva a entrega, o público e os critérios…','Describe the deliverable, audience and criteria…','Describe la entrega, el público y los criterios…')}
            onChange={e=>change({...data,task:e.target.value})}/>
          <div inert={busy}>
            {!!notes&&<label className="desk-line"><input type="checkbox" checked={data.notes} onChange={()=>change({...data,notes:!data.notes})}/>{t('Incluir notas do projeto','Include project notes','Incluir notas del proyecto')}</label>}
            {data.notes&&notes&&<pre>{notes}</pre>}
            {files.map((file,i)=><div key={i} className="desk-line">
              <details><summary>{excerptTitle(file)}</summary><pre>{file}</pre></details>
              {saved.includes(file)?<small>{t('Salvo','Saved','Guardado')}</small>:
                <button onClick={()=>void saveExcerpt(file)}>{t('Salvar trecho','Save excerpt','Guardar fragmento')}</button>}
              <button aria-label={t('Remover trecho','Remove excerpt','Quitar fragmento')} onClick={()=>removeFile(file)}><X size={15}/></button>
            </div>)}
            {pc.controls}
            <details className="desk-budget">
              <summary>{members.length===1?t('Limites','Limits','Límites'):strategies[strategy]} · {total} {total===1?t('etapa','step','etapa'):t('etapas','steps','etapas')} · ≤ {cap} {cap===1?t('chamada','call','llamada'):t('chamadas','calls','llamadas')}</summary>
              <div className="desk-pair">
                <label>{t('Fluxo','Flow','Flujo')}<select value={strategy} onChange={e=>setTeam({strategy:+e.target.value})}>
                  {strategies.map((name,i)=><option key={i} value={i}>{name}</option>)}</select></label>
                <label>{t('Rodadas','Rounds','Rondas')}<input type="number" min="1" max="4" value={rounds||''} onChange={e=>setTeam({rounds:+e.target.value})}/></label>
                <label>{t('Em simultâneo','Concurrency','Simultáneos')}<input type="number" min="1" max="4" disabled={strategy===1} value={parallel||''} onChange={e=>setTeam({parallel:+e.target.value})}/></label>
                <label>{t('Teto de chamadas','Call limit','Límite de llamadas')}<input type="number" min={total} max="96" value={cap||''} onChange={e=>setTeam({cap:+e.target.value})}/></label>
              </div>
              <small>{[t('Todos recebem as respostas da rodada anterior.','Everyone receives the previous round.','Todos reciben la ronda anterior.'),
                t('Cada agente recebe a resposta anterior.','Each agent receives the previous answer.','Cada agente recibe la respuesta anterior.'),
                t('O primeiro agente consolida as respostas dos demais.','The first agent combines the others’ answers.','El primer agente consolida las otras respuestas.')][strategy]}</small>
            </details>
          </div>
          <div className="desk-line">
            <button disabled={busy} onClick={()=>go('files')}>{code?<Braces size={16}/>:<FileText size={16}/>}{t('Arquivos','Files','Archivos')}</button>
            <button disabled={busy} onClick={()=>go('skills')}><Library size={16}/>Skills</button>
            {busy?<button className="plain" onClick={()=>active.current?.abort()}><Square size={14}/>{t('Parar','Stop','Parar')}</button>:
              <button className="primary" disabled={!task.trim()||pc.pending} onClick={()=>void run()}><Play size={14}/>{start}</button>}
          </div>
        </div>
        {code&&starters}
        <div className="desk-roster" inert={busy}>
          {members.map((v,i)=><button key={v.id} aria-pressed={panelVisible&&tab==='team'&&selected===i} onClick={()=>configure(i)}>
            <span>{i+1}</span><div>{v.name}<small>{resolveModel(v.settings.model)?.label??v.settings.model}{v.vcs?' · VCS':''}{v.settings.promptCache?' · Cache':''}</small></div>
            <SlidersHorizontal size={15}/></button>)}
          {members.length<8&&<button onClick={add}><Plus size={16}/>{t('Agente','Agent','Agente')}</button>}
        </div>
        {members.length===1&&<button disabled={busy} className="desk-template" onClick={template}>
          <Users size={15}/>{code?t('Montar trio de desenvolvimento','Build a development trio','Crear trío de desarrollo'):t('Montar equipe de análise','Build an analysis team','Crear equipo de análisis')}</button>}
        <small className="desk-note">{drive.connected?
          t('Equipe, pedido e resultados sincronizam pelo Drive. Só os trechos que você salvar acompanham o projeto.',
            'Team, task and results sync to Drive. Only explicitly saved excerpts follow your project.',
            'Equipo, solicitud y resultados se sincronizan con Drive. Solo se incluyen fragmentos guardados.'):
          t('Salvo neste dispositivo. Conecte o Drive para levar seu trabalho a outros aparelhos.',
            'Saved on this device. Connect Drive to access your work elsewhere.',
            'Guardado en este dispositivo. Conecta Drive para trabajar en otros dispositivos.')}</small>
        {issue&&<div role="alert" className="desk-line">{issue}<button onClick={keys}>{t('Chaves','Keys','Claves')}</button></div>}
        {report&&<Results key={report.created} report={report} running={busy} send={send} preview={i=>pc.preview(report,i)}
          source={code?undefined:(name,text)=>{addFile(t('Entrega','Deliverable','Entrega')+' · '+name+'\n'+text);focus()}}/>}
      </div>
    </div>
  </div>
}
