import type {ChatEvent,ChatRequest,Message,Settings} from '../../shared/types.ts'
import {engines,getModel,outputLimit,resolveModel,withModel} from '../../shared/models.ts'
import {reply,restoreSettings,storedSettings,validUsage} from '../chat/chat.ts'
import {maxBytes,messageSize,prepare} from '../chat/context.ts'
import {logic} from '../platform/logic.ts'
import {t,locale} from '../ui/i18n.ts'
import {references,runVcs} from '../vcs/automation.ts'
import {agentSettings,type Agent} from '../vcs/vcsHistory.ts'
import {list} from '../vcs/extensions.ts'
import {selectedSkills} from './library.ts'

export type Mode='work'|'code'
export type Member={
  id:string,name:string,mission:string,vcs?:string,skills:string[],window:number,
  settings:ReturnType<typeof storedSettings>
}
export type Team={members:Member[],strategy:number,rounds:number,parallel:number,cap:number}
export type RecordStep={
  name:string,model:string,round:number,text:string,calls:number,events:string[],
  status:'waiting'|'running'|'done'|'error'|'cancelled'|'skipped',
  input:number,output:number,cached:number,measured:number
}
export type Assignment={task:string,notes:string,context:string}
export type Report={task:string,created:number,rows:RecordStep[]}
export function member(name:string,settings:Settings,agent?:Agent):Member{
  const source=agent?.settings??settings
  const found=resolveModel(source.model)
  if(!found || found.picture || found.unavailable || found.provider!==source.provider){
    return {id:crypto.randomUUID(),name,mission:'',vcs:agent?.id,skills:[],window:0,settings:{...source}}
  }
  const initial=agent?agentSettings(agent):settings
  const model=getModel(initial.model)
  const value=withModel(model,agent?initial:{...initial,vcs:undefined,system:''})
  if(value.promptCache?.provider==='gemini')delete value.promptCache
  return {id:crypto.randomUUID(),name,mission:'',vcs:agent?.id,skills:[],window:model.context,
    settings:storedSettings({...value,image:false,maxTokens:value.maxTokens??Math.min(4096,outputLimit(model),Math.floor(model.context/2))})}
}

export function configured(m:Member,vcs:Agent[]){
  const agent=m.vcs?vcs.find(a=>a.id===m.vcs):undefined
  if(m.vcs && !agent)throw Error(t('VCS indisponível','Missing VCS','VCS no disponible'))
  if(resolveModel(m.settings.model)?.provider!==m.settings.provider || (agent&&resolveModel(agent.settings.model)?.provider!==agent.settings.provider))throw Error(t('Modelo indisponível','Missing model','Modelo no disponible'))
  const current=restoreSettings(m.settings)
  const preset=agent && agentSettings(agent)
  if(preset&&(getModel(preset.model).unavailable||getModel(preset.model).picture))throw Error(t('Modelo do VCS indisponível','Missing VCS model','Modelo del VCS no disponible'))
  const base=preset?.vcs?.locked?preset:current
  const model=getModel(base.model)
  if(model.unavailable||model.picture||model.id!==m.settings.model)throw Error(t('Confira o modelo do agente','Check agent model','Revisa el modelo del agente'))
  const settings=withModel(model,{...current,effort:base.effort,pro:base.pro,
    web:current.web&&(!preset||preset.web),code:current.code&&(!preset||preset.code),
    system:preset?.system??current.system,vcs:preset?.vcs,image:false})
  return settings
}

const integer=(x:number,min:number,max:number)=>Number.isSafeInteger(x)&&x>=min&&x<=max
export function room(m:Member,s:Settings){
  const model=getModel(s.model)
  const output=s.maxTokens??0
  if(!integer(m.window,1,model.context)||!integer(output,16,outputLimit(model)))return 0
  return logic().team_room(model.context,m.window,output,outputLimit(model))
}

export function schedule(team:Team){
  const {members,strategy,rounds,cap,parallel}=team
  if(!integer(members.length,1,8)||!integer(strategy,0,2)||!integer(rounds,1,4)||
    !integer(cap,rounds*members.length,96)||!integer(parallel,1,4))
    throw Error(t('Revise os limites de execução.','Check execution limits.','Revisa los límites de ejecución.'))
  const ids=members.map(m=>m.vcs).filter(Boolean)
  if(ids.length!==new Set(ids).size)throw Error(t('Use um VCS diferente por agente.','Use a distinct VCS per agent.','Usa un VCS diferente por agente.'))
  return new (logic().TeamPlan)(members.length,strategy,rounds,cap)
}

function fits(request:ChatRequest,limit:number){
  let tokens=0,bytes=0
  for(const message of [{text:request.system},...request.messages,{text:request.capabilities?JSON.stringify(request.capabilities):''}]){
    const size=messageSize(message)
    tokens+=size.cost+(message.text || 'files' in message?4:0)
    bytes+=size.bytes
  }
  if(tokens>limit||bytes>maxBytes)throw Error(t('O contexto não cabe. Reduza as referências ou aumente a janela.','Context too large. Reduce references or increase the window.','El contexto no cabe. Reduce las referencias o aumenta la ventana.'))
}

export function prepareTeam(team:Team,assignment:Assignment,suffix:string){
  if(!assignment.task.trim())throw Error(t('Descreva uma tarefa.','Describe a task.','Describe una tarea.'))
  const agents=list<Agent>('lume.vcs.1'+suffix)
  const participants=team.members.map(m=>{
    const s=configured(m,agents)
    if(!m.name.trim() || (s.temperature!==undefined && !(s.temperature>=0&&s.temperature<=2)) ||
      (s.topP!==undefined && !(s.topP>0&&s.topP<=1)) || (s.repetition!==undefined && !(s.repetition>0&&s.repetition<=2)))
      throw Error(t('Revise o nome e os parâmetros dos agentes.','Check agent names and parameters.','Revisa los nombres y parámetros de los agentes.'))
    const limit=room(m,s)
    if(!limit || m.settings.maxTokens!==s.maxTokens)throw Error(m.name+' · '+t('Revise a janela e a saída.','Check window and output.','Revisa ventana y salida.'))
    const skills=selectedSkills(suffix,m.skills)
    const mission=[m.mission,...skills.map(k=>k.name+'\n'+k.text)].filter(Boolean).join('\n\n')
    const prompt=(reviews:string,editor:boolean):Message=>({role:'user',
      text:logic().team_prompt(assignment.task,mission,assignment.notes,assignment.context,reviews,editor,locale())})
    fits({...s,messages:[prompt('',false)]},limit)
    return {s,limit,prompt,name:m.name,agent:agents.find(a=>a.id===m.vcs),skills}
  })
  return participants
}

export async function execute(team:Team,assignment:Assignment,suffix:string,participants:ReturnType<typeof prepareTeam>,
  signal:AbortSignal,update:(report:Report)=>void,send:typeof reply=reply){
  const plan=schedule(team)
  const rows:RecordStep[]=Array.from({length:plan.count()},(_,i)=>{
    const {s,name}=participants[plan.member(i)]
    return {name,model:engines[s.provider]+' · '+getModel(s.model).label,
      round:Math.floor(i/participants.length)+1,text:'',events:[],calls:0,status:'waiting',input:0,output:0,cached:0,measured:0}
  })
  const created=Date.now()
  const snapshot=():Report=>({created,task:assignment.task,rows:rows.map(r=>({...r,events:r.events.slice()}))})
  let last=0
  const refresh=(force=false)=>{
    const now=performance.now()
    if(force || now-last>66){last=now;update(snapshot())}
  }
  async function step(i:number){
    const row=rows[i],id=plan.member(i)
    const {s,limit,prompt,agent,skills}=participants[id]
    const sources=Array.from(plan.sources(i),j=>rows[j])
    if(sources.some(source=>source.status!=='done')){row.status='skipped';return}
    const text=sources.map(source=>source.name+'\n'+source.text).join('\n\n')
    const message=prompt(text,team.strategy===2&&id===0&&participants.length>1)
    const note=(label:string)=>{if(row.events.at(-1)!==label)row.events.push(label)}
    const check=()=>{
      signal.throwIfAborted()
      if(agent && JSON.stringify(list<Agent>('lume.vcs.1'+suffix).find(a=>a.id===agent.id))!==JSON.stringify(agent))
        throw Error(t('O VCS mudou.','VCS changed.','El VCS cambió.'))
      if(skills.length && JSON.stringify(selectedSkills(suffix,team.members[id].skills))!==JSON.stringify(skills))
        throw Error(t('Uma Skill mudou.','A skill changed.','Una Skill cambió.'))
    }
    try{
      check()
      row.status='running'
      refresh(true)
      fits({...s,messages:[message]},limit)
      if(s.vcs?.automatic&&s.vcs.retrieve){
        const info=prepare([],s,message,limit)
        const found=await references(suffix,s,assignment.task,signal,info.inputRoom,info.remainingBytes)
        message.files=found.files
        for(const f of found.files)note(f.name)
        for(const n of found.notes)note(n)
      }
      const request:ChatRequest={...s,messages:[message]}
      async function* guarded(input:ChatRequest,abort:AbortSignal):AsyncGenerator<ChatEvent>{
        check()
        fits(input,limit)
        if(!plan.claim())throw Error(t('Limite de chamadas da equipe atingido.','Team call limit reached.','Límite de llamadas alcanzado.'))
        row.calls++
        refresh(true)
        yield* send(input,abort)
      }
      let complete=false,warning=false
      for await(const event of runVcs(request,suffix,signal,guarded)){
        signal.throwIfAborted()
        if(event.type==='text')row.text+=event.delta
        if(event.type==='activity')note(event.label)
        if(event.type==='search')note(event.query)
        if(event.type==='warning'){warning=true;note(event.message)}
        if(event.type==='error')throw Error(event.message)
        if(event.type==='usage' && validUsage(event)){
          row.input+=event.input;row.output+=event.output;row.measured++
          if(event.cached!==undefined&&integer(event.cached,0,event.input))row.cached+=event.cached
        }
        if(event.type==='done'){
          complete=true
          if(event.partialUsage)note(t('Uso parcial','Partial usage','Uso parcial'))
        }
        refresh()
      }
      signal.throwIfAborted()
      if(warning)throw Error(t('Aviso do provedor. Repasse suspenso.','Provider warning. Handoff stopped.','Aviso del proveedor. Traspaso suspendido.'))
      if(!complete || !row.text.trim())throw Error(t('Resposta incompleta ou vazia.','Incomplete or empty response.','Respuesta incompleta o vacía.'))
      row.status='done'
    }catch(e){
      row.status=signal.aborted?'cancelled':'error'
      if(!signal.aborted)note(e instanceof Error?e.message:String(e))
    }
    refresh(true)
  }
  try{
    let next=0
    while(next<rows.length&&!signal.aborted){
      const width=plan.batch(next,team.parallel)
      await Promise.all(Array.from({length:width},(_,i)=>step(next+i)))
      next+=width
    }
    for(const row of rows)if(row.status==='waiting')row.status='cancelled'
    refresh(true)
    return snapshot()
  }finally{plan.free()}
}
