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

const registry={resolveModel,getModel,withModel,outputLimit,agentSettings,storedSettings,restoreSettings}
function messages(){
  return {
    vcs:t('VCS indisponível','Missing VCS','VCS no disponible'),
    model:t('Modelo indisponível','Missing model','Modelo no disponible'),
    vcsModel:t('Modelo do VCS indisponível','Missing VCS model','Modelo del VCS no disponible'),
    checkModel:t('Confira o modelo do agente','Check agent model','Revisa el modelo del agente'),
    task:t('Descreva uma tarefa.','Describe a task.','Describe una tarea.'),
    parameters:t('Revise o nome e os parâmetros dos agentes.','Check agent names and parameters.','Revisa los nombres y parámetros de los agentes.'),
    window:t('Revise a janela e a saída.','Check window and output.','Revisa ventana y salida.')
  }
}

export function member(name:string,settings:Settings,agent?:Agent):Member{
  return logic().team_member(crypto.randomUUID(),name,settings,agent,registry)
}

export function configured(m:Member,vcs:Agent[]):Settings{
  return logic().team_configured(m,vcs,registry,messages())
}

export function room(m:Member,s:Settings){
  return logic().team_input_limit(m,s,registry)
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

type Prepared={s:Settings,limit:number,mission:string,name:string,agent:Agent|undefined,skills:ReturnType<typeof selectedSkills>}
export function prepareTeam(team:Team,assignment:Assignment,suffix:string){
  function participant({s,limit,mission,name,agent,skills}:Prepared){
    const prompt=(reviews:string,editor:boolean):Message=>({role:'user',
      text:logic().team_prompt(assignment.task,mission,assignment.notes,assignment.context,reviews,editor,locale())})
    fits({...s,messages:[prompt('',false)]},limit)
    return {s,limit,prompt,name,agent,skills}
  }
  const participants:ReturnType<typeof participant>[]=logic().team_prepare(team.members,assignment.task,registry,messages(),{
    agents:()=>list<Agent>('lume.vcs.1'+suffix),
    skills:(ids:string[])=>selectedSkills(suffix,ids),
    participant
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
