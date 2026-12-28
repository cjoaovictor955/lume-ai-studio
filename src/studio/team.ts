import type {ChatEvent,ChatRequest,Message,Settings} from '../../shared/types.ts'
import {engines,getModel,outputLimit,resolveModel,withModel} from '../../shared/models.ts'
import {reply,restoreSettings,storedSettings} from '../chat/chat.ts'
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
  return logic().team_schedule(team,
    t('Revise os limites de execução.','Check execution limits.','Revisa los límites de ejecución.'),
    t('Use um VCS diferente por agente.','Use a distinct VCS per agent.','Usa un VCS diferente por agente.'))
}

function fits(request:ChatRequest,limit:number){
  if(!logic().team_fits(request,limit,maxBytes,messageSize))
    throw Error(t('O contexto não cabe. Reduza as referências ou aumente a janela.','Context too large. Reduce references or increase the window.','El contexto no cabe. Reduce las referencias o aumenta la ventana.'))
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
  const labels=participants.map(({s,name})=>({name,model:engines[s.provider]+' · '+getModel(s.model).label}))
  const plan=schedule(team)
  const created=Date.now()
  const snapshot=():Report=>({created,task:assignment.task,rows:plan.snapshot(labels)})
  let last=0
  const refresh=(force=false)=>{
    const now=performance.now()
    if(force || now-last>66){last=now;update(snapshot())}
  }
  async function step(i:number){
    const id=plan.member(i)
    const {s,limit,prompt,agent,skills}=participants[id]
    const reviews=plan.start(i,labels)
    if(reviews===undefined)return
    const check=()=>{
      signal.throwIfAborted()
      if(agent && JSON.stringify(list<Agent>('lume.vcs.1'+suffix).find(a=>a.id===agent.id))!==JSON.stringify(agent))
        throw Error(t('O VCS mudou.','VCS changed.','El VCS cambió.'))
      if(skills.length && JSON.stringify(selectedSkills(suffix,team.members[id].skills))!==JSON.stringify(skills))
        throw Error(t('Uma Skill mudou.','A skill changed.','Una Skill cambió.'))
    }
    try{
      check()
      const message=prompt(reviews,plan.editor(i))
      refresh(true)
      fits({...s,messages:[message]},limit)
      if(s.vcs?.automatic&&s.vcs.retrieve){
        const info=prepare([],s,message,limit)
        const found=await references(suffix,s,assignment.task,signal,info.inputRoom,info.remainingBytes)
        message.files=found.files
        for(const f of found.files)plan.note(i,f.name)
        for(const n of found.notes)plan.note(i,n)
      }
      const request:ChatRequest={...s,messages:[message]}
      async function* guarded(input:ChatRequest,abort:AbortSignal):AsyncGenerator<ChatEvent>{
        check()
        fits(input,limit)
        if(!plan.claim_step(i))throw Error(t('Limite de chamadas da equipe atingido.','Team call limit reached.','Límite de llamadas alcanzado.'))
        refresh(true)
        yield* send(input,abort)
      }
      const partial=t('Uso parcial','Partial usage','Uso parcial')
      for await(const event of runVcs(request,suffix,signal,guarded)){
        signal.throwIfAborted()
        plan.event(i,event,partial)
        refresh()
      }
      signal.throwIfAborted()
      plan.finish(i,t('Aviso do provedor. Repasse suspenso.','Provider warning. Handoff stopped.','Aviso del proveedor. Traspaso suspendido.'),
        t('Resposta incompleta ou vazia.','Incomplete or empty response.','Respuesta incompleta o vacía.'))
    }catch(e){
      plan.fail(i,signal.aborted,e instanceof Error?e.message:String(e))
    }
    refresh(true)
  }
  try{
    let next=0
    while(next<plan.count()&&!signal.aborted){
      const width=plan.batch(next,team.parallel)
      await Promise.all(Array.from({length:width},(_,i)=>step(next+i)))
      next+=width
    }
    plan.cancel_waiting()
    refresh(true)
    return snapshot()
  }finally{plan.free()}
}
