import {challenge,compareSample,exercises,type Mode,type Sample,type Trial} from './experiments.ts'
import type {reply} from '../chat/chat.ts'

export type Pattern={code:string}|{circles:boolean[]}
type Draft={
  mode:Mode,title:string,level:number,original:Sample,taskText:string,manual?:string,pattern?:Pattern
}

export function newDraft(mode:Mode,title=exercises[mode][0],level=1):Draft{
  const original=challenge(title,level)
  let pattern:Pattern|undefined
  if(title==='Código minúsculo')pattern={code:Math.random().toString(36).slice(2,10).padEnd(8,'0').toUpperCase()}
  if(title==='Contar formas')pattern={circles:Array.from({length:(4+level*2)**2/2},()=>Math.random()<.45)}
  return {mode,title,level,original,taskText:original.text,pattern}
}

// Drafts last only while this dialog is open. Keep the drawing instructions, never uploaded media.
export class LabDrafts {
  private last=new Map<Mode,string>()
  private saved=new Map<string,Draft>()
  switch(current:Draft,mode:Mode,title=this.last.get(mode)??exercises[mode][0]){
    this.last.set(current.mode,current.title)
    this.saved.set(current.mode+'/'+current.title,current)
    return this.saved.get(mode+'/'+title)??newDraft(mode,title)
  }
}

export type Round={
  batch:number,title:string,sample:Sample,order:readonly string[],blind:boolean,offset:number
}

export function makeRound(batch:number,title:string,sample:Sample,targets:string[],blind:boolean):Round{
  const pair=blind && targets.length===2
  const order=pair && Math.random()<.5?[...targets].reverse():targets
  return {batch,title,sample,order,blind:pair,offset:0}
}

// Resume only the interrupted round. Keep its exact capture, original alias order and batch ID.
export async function* runRound(round:Round,signal:AbortSignal,
  start:(pending:Round,model:string,alias?:string)=>void,progress:(text:string)=>void,
  send?:typeof reply){
  const {order,blind,offset,batch,title,sample}=round
  let index=offset
  const alias=()=>blind?(index===0?'A':'B'):undefined
  const started=(model:string)=>start({...round,offset:index},model,alias())
  for await(const result of compareSample(order.slice(offset),title,sample,signal,started,progress,send)){
    yield {...result,batch,alias:alias()}
    index++
  }
}

export type ResultView='all'|'hits'|'misses'|'pairs'|'pending'|'ungraded'
export function resultList(results:Trial[],different:Set<number>,pending:Set<number>,view:ResultView){
  return results.map((row,i)=>({row,id:results.length-i})).filter(({row})=>{
    switch(view){
      case 'all':return true
      case 'hits':return row.match===true
      case 'misses':return row.match===false
      case 'ungraded':return row.match===undefined
      case 'pairs':return row.batch!==undefined && different.has(row.batch)
      case 'pending':return row.batch!==undefined && pending.has(row.batch)
    }
  })
}
