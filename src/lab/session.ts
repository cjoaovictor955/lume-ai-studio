import {compareSample,exercises,type Mode,type Sample,type Trial} from './experiments.ts'
import {locale} from '../ui/i18n.ts'
import type {reply} from '../chat/chat.ts'
import {logic} from '../platform/logic.ts'

export type Pattern={code:string}|{circles:boolean[]}
type Draft={
  mode:Mode,title:string,level:number,original:Sample,taskText:string,manual?:string,pattern?:Pattern
}

export function newDraft(mode:Mode,title=exercises[mode][0],level=1):Draft{
  return logic().lab_draft(mode,title,level,locale(),Math.random)
}

// Drafts last only while this dialog is open. Keep the drawing instructions, never uploaded media.
export class LabDrafts {
  private last=new Map<Mode,string>()
  private saved=new Map<string,Draft>()
  switch(current:Draft,mode:Mode,title=this.last.get(mode)??exercises[mode][0]):Draft{
    return logic().lab_switch_draft(this.last,this.saved,current,mode,title,locale(),Math.random)
  }
}

export type Round={
  batch:number,title:string,sample:Sample,order:readonly string[],blind:boolean,offset:number
}

export function makeRound(batch:number,title:string,sample:Sample,targets:string[],blind:boolean):Round{
  return logic().lab_round(batch,title,sample,targets,blind,Math.random)
}

// Resume only the interrupted round. Keep its exact capture, original alias order and batch ID.
export async function* runRound(round:Round,signal:AbortSignal,
  start:(pending:Round,model:string,alias?:string)=>void,progress:(text:string)=>void,
  send?:typeof reply):AsyncGenerator<Trial & {batch:number,alias:string|undefined},void>{
  const {order,blind,offset,batch,title,sample}=round
  let index=offset
  const started=(model:string)=>logic().lab_start_round(round,index,model,blind,start)
  for await(const result of compareSample(order.slice(offset),title,sample,signal,started,progress,send)){
    yield logic().lab_round_result(result,batch,blind,index)
    index++
  }
}

export type ResultView='all'|'hits'|'misses'|'pairs'|'pending'|'ungraded'
export function resultList(results:Trial[],different:Set<number>,pending:Set<number>,view:ResultView):{row:Trial,id:number}[]{
  return logic().lab_result_list(results,different,pending,view)
}
