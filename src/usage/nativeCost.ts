import type {Expense} from '../../shared/media.ts'
import {generation,generations,validUsage,type Generation,type Turn} from '../chat/chat.ts'
import {logic,type bindings} from '../platform/logic.ts'
import {mediaCost} from './mediaRates.ts'
import type {Rates} from './pricing.ts'

// Float64 layouts and flags shared with native/src/cost.rs.
const requestFields=10,costFields=17,maxModels=128
const tokens=1,audio=2,image=3,reported=4,unknown=5,kindMask=7
const recent=8,partial=16,tools=32,byok=64,partialMedia=128
// Separate validity bits returned by pricing_request_fields in pricing.rs.
const validCache=1,validCalls=2,validReport=4
const numeric=(value:unknown)=>typeof value==='number'?value:NaN
type Lookup=(input:number,time?:number)=>Rates|undefined
type Prices=(model:string)=>Lookup
type Group={slot:number,router:boolean,rate:Lookup}

function emptyCost(){
  return {audio:0,image:0,input:0,cached:0,output:0,web:0,reported:0,total:0,requests:0,priced:0,
    saved:0,calls:0,missing:0,unknownCache:false,unpricedTools:false,byok:false,unknownRate:false,reportedCount:0}
}
export type Cost=ReturnType<typeof emptyCost>

function readCost(data:Float64Array,slot:number):Cost {
  const i=slot*costFields
  const audio=data[i],image=data[i+1],input=data[i+2],cached=data[i+3],output=data[i+4],web=data[i+5],reported=data[i+6]
  return {audio,image,input,cached,output,web,reported,total:0,
    requests:data[i+8],priced:data[i+9],saved:data[i+7],calls:data[i+10],missing:data[i+11],unknownCache:!!data[i+13],
    unpricedTools:!!data[i+14],byok:!!data[i+15],unknownRate:!!data[i+16],reportedCount:data[i+12]}
}

function summary(groups:Map<string,Group>,read:(slot:number)=>Cost){
  function result(slot:number){
    const sum=read(slot)
    sum.total=sum.audio+sum.image+sum.input+sum.cached+sum.output+sum.web+sum.reported
    return sum
  }
  const models=new Map<string,Cost>()
  for(const [id,group] of groups)models.set(id,result(group.slot))
  return {total:result(0),last:result(1),models}
}

export function nativeCost(wasm:WebAssembly.Exports,turns:Turn[],expenses:Expense[],prices:Prices) {
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume cost module')
  const rows=new Float64Array(memory.buffer,Number(INPUT.value),requestFields*capacity())
  const totals=new Float64Array(memory.buffer,Number(OUTPUT.value),costFields*(maxModels+2))
  // Slots zero and one exist even if every voice answer is skipped. Clear
  // each model slot only once, immediately before its first batch.
  let cleared=2*costFields
  totals.fill(0,0,cleared)
  const groups=collect(turns,expenses,prices,rows,(count,models)=>{
    const end=(models+2)*costFields
    if(end>cleared){
      totals.fill(0,cleared,end)
      cleared=end
    }
    return run(count)
  },maxModels)
  return groups && summary(groups,slot=>readCost(totals,slot))
}

// The optional Wasm accumulator takes blocks. The local fallback consumes
// the same normalized requests one at a time, without a model or history cap.
function collect(turns:Turn[],expenses:Expense[],prices:Prices,rows:Float64Array,run:(count:number,models:number)=>number,limit:number) {
  let requestFieldsFor:typeof bindings.pricing_request_fields|undefined
  const groups=new Map<string,Group>()
  let offset=0

  const add=(answer:Generation,last:boolean)=>{
    const id=answer?.model
    let group=groups.get(id)
    if(!group && typeof id==='string'){
      if(groups.size===limit)return false
      group={slot:groups.size+2,router:id.startsWith('@openrouter:')||id.startsWith('@paint:openrouter:'),rate:prices(id)}
      groups.set(id,group)
    }
    const prior=answer?.priorUsage
    const count=group && Array.isArray(prior)?prior.length:0
    for(let i=0;i<=count;i++){
      if(offset===rows.length){
        if(run(offset/requestFields,groups.size)!==1)return false
        offset=0
      }
      const pos=offset
      offset+=requestFields
      rows[pos]=group?.slot??0
      if(!group){rows[pos+1]=0;continue}
      const item=i===count?answer.usage:prior?.[i]
      // These flags describe the generation and must be counted only once.
      const flags=(last?recent:0) | (i===0 && answer.partialUsage?partial:0) | (answer.unpricedTools?tools:0)
      if(!item){rows[pos+1]=flags;continue}
      // Validate the same counts that enter the batch, even for live getters.
      const {input,output}=item
      if(!validUsage({type:'usage',input,output})){rows[pos+1]=flags;continue}
      const {webCalls,cached}=item
      let cacheHit=-1
      if(group.router){
        // Only OpenRouter can replace the entire request with a reported
        // amount. Zero still takes precedence over media, tokens and tools.
        requestFieldsFor??=logic().pricing_request_fields
        const amount=numeric(item.costUsd),calls=numeric(webCalls),hit=numeric(cached)
        const fields=requestFieldsFor(input,hit,calls,amount)
        rows[pos+5]=(fields & validCalls)?calls:0
        if(fields & validReport){
          rows[pos+1]=flags | reported | (item.byok?byok:0)
          rows[pos+6]=amount
          continue
        }
        if(fields & validCache)cacheHit=hit
      }else{
        // Ordinary requests already cross into Wasm once per block. Validate
        // counts while packing them, without a second crossing per request.
        rows[pos+5]=webCalls!==undefined && Number.isSafeInteger(webCalls) && webCalls>=0?webCalls:0
        if(cached!==undefined && Number.isSafeInteger(cached) && cached>=0 && cached<=input)cacheHit=cached
      }
      const media=item.media
      if(media){
        const value=mediaCost(id,{type:'usage',input,output,cached,media})
        if(value===undefined || !Number.isFinite(value) || value<0){rows[pos+1]=flags | unknown;continue}
        rows[pos+1]=flags | (media.kind==='image'?image:audio) | (media.partial?partialMedia:0)
        rows[pos+6]=value
      }else{
        const rate=group.rate(input,answer.finishedAt)
        if(!rate){rows[pos+1]=flags | unknown;continue}
        rows[pos+1]=flags | tokens
        rows[pos+2]=input
        rows[pos+3]=output
        rows[pos+4]=cacheHit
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
    const charges=turn.answer.expenses
    if(Array.isArray(charges))for(const a of charges)if(!add(a,last))return null
  }
  if(Array.isArray(expenses))for(const a of expenses)if(!add(a,false))return null
  if(offset && run(offset/requestFields,groups.size)!==1)return null
  return groups
}

// Mirror only the arithmetic in native/src/cost.rs. Fields not used by the
// current kind may still contain values from a previous request.
function addCost(sum:Cost,row:Float64Array){
  const flags=row[1],kind=flags & kindMask
  if(flags & partial)sum.missing++
  if(flags & tools)sum.unpricedTools=true
  if(!kind){sum.missing++;return}
  const calls=row[5],price=row[6]
  sum.requests++
  sum.calls+=calls
  if(kind===unknown){sum.unknownRate=true;return}
  sum.priced++
  if(kind===tokens){
    const input=row[2],hit=row[4],cached=hit<0?0:hit,cachePrice=row[7]
    if(input>0 && hit<0 && price!==cachePrice)sum.unknownCache=true
    sum.input+=(input-cached)*price/1e6
    sum.cached+=cached*cachePrice/1e6
    sum.saved+=cached*(price-cachePrice)/1e6
    sum.output+=row[3]*row[8]/1e6
    sum.web+=calls*row[9]
  }else if(kind===reported){
    sum.reported+=price
    sum.reportedCount++
    if(flags & byok)sum.byok=true
  }else{
    if(kind===image)sum.image+=price
    else sum.audio+=price
    if(flags & partialMedia)sum.missing++
  }
}

export function localCost(turns:Turn[],expenses:Expense[],prices:Prices){
  const sums=[emptyCost(),emptyCost()]
  const row=new Float64Array(requestFields)
  const groups=collect(turns,expenses,prices,row,()=>{
    const slot=row[0]
    if(!slot){sums[0].missing++;return 1}
    addCost(sums[slot]??=emptyCost(),row)
    addCost(sums[0],row)
    if(row[1] & recent)addCost(sums[1],row)
    return 1
  },Infinity)
  if(!groups)throw new Error('Local cost accumulator rejected a request')
  return summary(groups,slot=>sums[slot])
}
