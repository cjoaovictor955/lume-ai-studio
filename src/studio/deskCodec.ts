import {resolveModel} from '../../shared/models.ts'
import {validPromptCache} from '../../shared/promptCache.ts'
import {t} from '../ui/i18n.ts'
import type {Desk} from './desks.ts'
import type {Member,Mode,RecordStep} from './team.ts'

export type DeskEntry={mode:Mode,project:string,versions:Desk[]}
export type DeskBundle={version:1,entries:DeskEntry[]}

function invalid():never{
  throw Error(t('Dados inválidos em Work ou Code.','Invalid Work or Code data.','Datos no válidos en Work o Code.'))
}
function object(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v))invalid()
  return v as Record<string,unknown>
}
function text(v:unknown){return typeof v==='string'?v:invalid()}
function flag(v:unknown){return typeof v==='boolean'?v:invalid()}
function id(v:unknown){
  if(typeof v!=='string'||!v||v.length>256||/[\u0000-\u001f/\\]/.test(v))invalid()
  return v
}
export function projectId(value:unknown){return value===''?'':id(value)}
function count(v:unknown,max=Number.MAX_SAFE_INTEGER,min=0){
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)invalid()
  return v
}
function oneOf<const T extends string>(v:unknown,...choices:T[]):T{
  return choices.find(s=>s===v)??invalid()
}
function list(v:unknown,max:number,min=0):unknown[]{
  if(!Array.isArray(v)||v.length>max||v.length<min)invalid()
  return v
}
function unique<T>(items:T[],key:(x:T)=>string){
  if(new Set(items.map(key)).size!==items.length)invalid()
  return items
}
function effort(v:unknown){return oneOf(v,'auto','none','low','medium','high','xhigh','max')}

// Build a fresh object in a stable order for hashing. Never serialize an
// entire connection, VCS permissions, provider credentials or file handles.
function settings(value:unknown):Member['settings']{
  const s=object(value),model=resolveModel(s.model)
  if(!model||model.provider!==s.provider||model.picture)invalid()
  const out:Member['settings']={provider:model.provider,model:text(s.model),system:text(s.system),
    effort:effort(s.effort),web:flag(s.web),code:flag(s.code),image:flag(s.image)}
  for(const key of ['pro','compact','rolling','recallWeb','reuseCode'] as const){
    if(s[key]!==undefined)out[key]=flag(s[key])
  }
  if(s.memory!==undefined)out.memory=oneOf(s.memory,'1g','4g','16g','64g')
  for(const key of ['maxTokens','toolLimit'] as const){
    if(s[key]!==undefined)out[key]=count(s[key],100_000_000)
  }
  for(const key of ['temperature','topP','repetition'] as const){
    const n=s[key]
    if(n!==undefined){
      if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>(key==='topP'?1:2))invalid()
      out[key]=n
    }
  }
  if(s.limits!==undefined){
    const limits=object(s.limits)
    out.limits={maxOutput:count(limits.maxOutput,100_000_000,1)}
    if(limits.context!==undefined)out.limits.context=count(limits.context,100_000_000,1)
    if(limits.efforts!==undefined)out.limits.efforts=list(limits.efforts,16).map(effort)
  }
  if(s.promptCache!==undefined&&object(s.promptCache).provider!=='gemini'){
    const cache=s.promptCache
    if(!validPromptCache(model,cache)||cache.provider==='gemini')invalid()
    out.promptCache=cache.provider==='anthropic'?{provider:cache.provider,mode:cache.mode,ttl:cache.ttl}
      :cache.mode?{provider:'openai',key:cache.key,mode:cache.mode,ttl:cache.ttl}
      :{provider:'openai',key:cache.key,retention:cache.retention}
  }
  return out
}

function member(value:unknown):Member{
  const m=object(value)
  return {id:id(m.id),name:text(m.name),mission:text(m.mission),window:count(m.window,100_000_000),
    ...(m.vcs!==undefined&&{vcs:id(m.vcs)}),skills:unique(list(m.skills,10_000).map(id),k=>k),
    settings:settings(m.settings)}
}
function row(value:unknown):RecordStep{
  const r=object(value)
  return {name:text(r.name),model:text(r.model),round:count(r.round,4,1),text:text(r.text),
    calls:count(r.calls,96),events:list(r.events,100_000).map(text),
    status:oneOf(r.status,'done','error','cancelled','skipped'),
    input:count(r.input),output:count(r.output),cached:count(r.cached),measured:count(r.measured)}
}
export function portableDesk(value:unknown):Desk{
  const d=object(value),team=object(d.team)
  const desk:Desk={task:text(d.task),notes:flag(d.notes),
    tasks:unique(list(d.tasks,100_000).map(value=>{
      const item=object(value)
      return {id:id(item.id),text:text(item.text),done:flag(item.done)}
    }),task=>task.id),
    team:{members:unique(list(team.members,8,1).map(member),m=>m.id),strategy:count(team.strategy,2),
      rounds:count(team.rounds,4,1),parallel:count(team.parallel,4,1),cap:count(team.cap,96)},
    history:list(d.history,20).map(value=>{
      const report=object(value)
      return {task:text(report.task),created:count(report.created,8_640_000_000_000_000),
        rows:list(report.rows,32,1).map(row)}
    })}
  if(d.excerpts!==undefined){
    desk.excerpts=list(d.excerpts,250_000).map(text)
    if(desk.excerpts.reduce((sum,item)=>sum+item.length,0)>250_000)invalid()
  }
  return desk
}

export function decodeDesks(value:unknown):DeskEntry[]{
  if(value===undefined)return []
  const bundle=object(value)
  if(bundle.version!==1)invalid()
  return unique(list(bundle.entries,10_000).map(value=>{
    const item=object(value)
    return {mode:oneOf(item.mode,'work','code'),project:projectId(item.project),
      versions:list(item.versions,10_000,1).map(portableDesk)}
  }),e=>JSON.stringify([e.mode,e.project]))
}
