import type {Expense} from '../../shared/media.ts'
import {generation,generations,validUsage,type Generation,type Turn} from '../chat/chat.ts'
import {mediaCost} from './mediaRates.ts'
import type {Cost,Rates} from './pricing.ts'

// Float64 layouts and flags shared with native/src/cost.cpp.
const requestFields=10,costFields=17,maxModels=128
const tokens=1,audio=2,image=3,reported=4,unknown=5
const recent=8,partial=16,tools=32,byok=64,partialMedia=128
type Lookup=(input:number,time?:number)=>Rates|undefined
type Group={slot:number,router:boolean,rate:Lookup}

function readCost(data:Float64Array,slot:number):Cost {
  const i=slot*costFields
  const audio=data[i],image=data[i+1],input=data[i+2],cached=data[i+3],output=data[i+4],web=data[i+5],reported=data[i+6]
  return {audio,image,input,cached,output,web,reported,total:audio+image+input+cached+output+web+reported,
    requests:data[i+8],priced:data[i+9],saved:data[i+7],calls:data[i+10],missing:data[i+11],unknownCache:!!data[i+13],
    unpricedTools:!!data[i+14],byok:!!data[i+15],unknownRate:!!data[i+16],reportedCount:data[i+12]}
}

export function nativeCost(wasm:WebAssembly.Exports,turns:Turn[],expenses:Expense[],prices:(model:string)=>Lookup) {
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume cost module')
  const rows=new Float64Array(memory.buffer,Number(INPUT.value),requestFields*capacity())
  const totals=new Float64Array(memory.buffer,Number(OUTPUT.value),costFields*(maxModels+2))
  totals.fill(0)
  const groups=new Map<string,Group>()
  let offset=0

  const add=(answer:Generation,last:boolean)=>{
    const id=answer?.model
    let group=groups.get(id)
    if(!group && typeof id==='string'){
      if(groups.size===maxModels)return false
      group={slot:groups.size+2,router:id.startsWith('@openrouter:')||id.startsWith('@paint:openrouter:'),rate:prices(id)}
      groups.set(id,group)
    }
    const prior=Array.isArray(answer?.priorUsage)?answer.priorUsage:undefined
    const count=group && prior?prior.length:0
    for(let i=0;i<=count;i++){
      if(offset===rows.length){
        if(run(offset/requestFields)!==1)return false
        offset=0
      }
      const pos=offset
      offset+=requestFields
      rows[pos]=group?.slot??0
      if(!group){rows[pos+1]=0;continue}
      const item=i===count?answer.usage:prior?.[i]
      // These flags describe the generation and must be counted only once.
      const flags=(last?recent:0) | (i===0 && answer.partialUsage?partial:0) | (answer.unpricedTools?tools:0)
      if(!validUsage(item)){rows[pos+1]=flags;continue}
      const {costUsd,webCalls,cached}=item
      rows[pos+5]=webCalls!==undefined && Number.isSafeInteger(webCalls) && webCalls>=0?webCalls:0
      if(group.router && typeof costUsd==='number' && Number.isFinite(costUsd) && costUsd>=0 && costUsd<=Number.MAX_SAFE_INTEGER){
        rows[pos+1]=flags | reported | (item.byok?byok:0)
        rows[pos+6]=costUsd
      }else if(item.media){
        const value=mediaCost(id,item)
        if(value===undefined || !Number.isFinite(value) || value<0){rows[pos+1]=flags | unknown;continue}
        rows[pos+1]=flags | (item.media.kind==='image'?image:audio) | (item.media.partial?partialMedia:0)
        rows[pos+6]=value
      }else{
        const rate=group.rate(item.input,answer.finishedAt)
        if(!rate){rows[pos+1]=flags | unknown;continue}
        rows[pos+1]=flags | tokens
        rows[pos+2]=item.input
        rows[pos+3]=item.output
        rows[pos+4]=cached!==undefined && Number.isSafeInteger(cached) && cached>=0 && cached<=item.input?cached:-1
        rows[pos+6]=rate.input
        rows[pos+7]=rate.cached
        rows[pos+8]=rate.output
        rows[pos+9]=rate.web
      }
    }
    return true
  }

  for(let i=0;i<turns.length;i++){
    const turn=turns[i],last=i===turns.length-1
    if(turn.edited || turn.voiceSession){
      for(const a of generations(turn)){
        if(turn.voiceSession && a.model.startsWith('gpt-live-1.') && !a.usage)continue
        if(!add(a,last))return null
      }
    }else if(!add(generation(turn.answer),last))return null
    if(Array.isArray(turn.answer.expenses))for(const a of turn.answer.expenses)if(!add(a,last))return null
  }
  if(Array.isArray(expenses))for(const a of expenses)if(!add(a,false))return null
  if(offset && run(offset/requestFields)!==1)return null
  const models=new Map<string,Cost>()
  for(const [id,group] of groups)models.set(id,readCost(totals,group.slot))
  return {total:readCost(totals,0),last:readCost(totals,1),models}
}
