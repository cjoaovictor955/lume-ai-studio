import type {Expense} from '../../shared/media.ts'
import {resolveModel} from '../../shared/models.ts'
import type {Turn} from '../chat/chat.ts'
import {locale} from '../ui/i18n.ts'
import {cost} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import {logic} from '../platform/logic.ts'
import {nativeCost,localCost,type Cost} from './nativeCost.ts'

export type {Cost}

export type Rates={input:number,cached:number,output:number,web:number}
type Listed=Rates & {long?:boolean,peak?:boolean}
export type Overrides=Record<string,Rates>
// Imports can run before prepareLogic(). Reuse the same records once ready.
let listed:Map<string,Listed>|undefined
function standard():Map<string,Listed> {
  return listed??=logic().pricing_standard()
}

function rateId(id:string) {
  const model=resolveModel(id)
  if(model?.provider==='openai' && model.apiId){
    const base=model.apiId.replace(/-\d{4}-\d{2}-\d{2}$/,'')
    // Only known OpenAI IDs may inherit a base price. Other providers can
    // share an API identifier, and embeddings aren't in the chat catalog.
    if(resolveModel(base)?.provider==='openai' || base.startsWith('text-embedding-'))return base
  }
  return model?.id??id
}
export function listedRates(model:string) {
  return standard().get(rateId(model))
}
function copyRates(rate:Rates):Rates {
  return {input:rate.input,cached:rate.cached,output:rate.output,web:rate.web}
}
function unchanged(rate:Rates,saved:Rates) {
  return Object.is(rate.input,saved.input) && Object.is(rate.cached,saved.cached) &&
    Object.is(rate.output,saved.output) && Object.is(rate.web,saved.web)
}
// Only remember data properties. Never treat a getter result as permanent
// validation, or retain an old override after an edit in the settings form.
const validated=new WeakMap<object,Rates>()
function remember(rate:Rates) {
  for(const key of ['input','cached','output','web']){
    if(Object.getOwnPropertyDescriptor(rate,key)?.writable===undefined)return
  }
  validated.set(rate,copyRates(rate))
}
export function validRates(value:unknown):value is Rates {
  if(!value || typeof value!=='object')return false
  const saved=validated.get(value)
  if(saved && unchanged(value as Rates,saved))return true
  if(!logic().pricing_valid(value))return false
  remember(value as Rates)
  return true
}
export function overrides(raw:string|null):Overrides {
  try {
    const value=JSON.parse(raw??'{}')
    if(!value || Array.isArray(value) || typeof value!=='object')return {}
    return Object.fromEntries(Object.entries(value).filter(([id,v])=>resolveModel(id) && validRates(v))) as Overrides
  } catch {return {}}
}

export const longThreshold=272_000
function tariff(id:string,custom:Overrides):Listed|{fixed:Rates}|undefined {
  // Resolve the live catalog each time. With no candidate override the
  // Rust-built map already contains the exact answer, including misses.
  const exact=Object.hasOwn(custom,id)
  const key=exact?id:rateId(id)
  if(!exact && (key===id || !Object.hasOwn(custom,key)))return standard().get(key)
  // Inspect the cache only for data properties. A live getter must be read
  // once by the tariff selector, never first as a speculative cache lookup.
  const candidate:Rates|undefined=Object.getOwnPropertyDescriptor(custom,key)?.value
  if(candidate){
    const saved=validated.get(candidate)
    if(saved && unchanged(candidate,saved))return {fixed:candidate}
  }
  const selected:Listed|{fixed:Rates}|undefined=logic().pricing_tariff(id,custom,rateId,standard())
  if(selected && 'fixed' in selected)remember(selected.fixed)
  return selected
}
let lastTime:number|undefined,lastPeak=false
function peakHours(time?:number) {
  if(typeof time!=='number')return logic().pricing_peak(time)
  if(time!==lastTime){
    lastPeak=logic().pricing_peak(time)
    lastTime=time
  }
  return lastPeak
}
// Only the finite set of listed records can acquire tier adjustments.
const tiers=new WeakMap<Listed,{base:Rates,long:boolean,peak:boolean,result:Rates}>()
function adjusted(rate:Listed,long:boolean,peak:boolean):Rates {
  if(!long && !peak)return rate
  const saved=tiers.get(rate)
  if(saved && saved.long===long && saved.peak===peak && unchanged(rate,saved.base))return saved.result
  const result:Rates=logic().pricing_adjusted(rate,long,peak)
  tiers.set(rate,{base:copyRates(rate),long,peak,result})
  return result
}
function requestRate(id:string,input:number,custom:Overrides,time:number|undefined,copy:boolean) {
  const rate=tariff(id,custom)
  if(!rate)return
  if('fixed' in rate)return rate.fixed
  // Long-context prices apply to all tokens in the individual request.
  const result=adjusted(rate,!!rate.long && input>longThreshold,!!rate.peak && peakHours(time))
  return copy?copyRates(result):result
}
export function rateFor(id:string,input:number,custom:Overrides,time?:number) {
  return requestRate(id,input,custom,time,true)
}

export function incomplete(row:Cost) {
  return row.missing>0 || row.unknownRate || row.unpricedTools || row.byok
}

// Resolve once per model per summary. Context and peak rates are selected
// per request, including each round of an edited answer.
function modelRates(id:string,custom:Overrides) {
  const rate=tariff(id,custom)
  if(!rate)return ()=>undefined
  if('fixed' in rate)return ()=>rate.fixed
  const long=rate.long && adjusted(rate,true,false)
  const peak=rate.peak && adjusted(rate,false,true)
  return (input:number,time?:number)=>long && input>longThreshold?long:peak && peakHours(time)?peak:rate
}

const loadCost=lazyWasm(cost)
export function nativeConversationCost(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  if(turns.length+(Array.isArray(expenses)?expenses.length:0)<32)return null
  const wasm=loadCost()
  return wasm?nativeCost(wasm,turns,expenses,id=>modelRates(id,custom)):null
}

export function conversationCost(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  return nativeConversationCost(turns,custom,expenses)??conversationCostTypeScript(turns,custom,expenses)
}

export function conversationCostTypeScript(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  // Unlike the batched accumulator, this public path reads overrides per
  // request. Callers can supply live getters in addition to saved JSON.
  return localCost(turns,expenses,id=>(input,time)=>requestRate(id,input,custom,time,false))
}

const currencies=new Map<string,Intl.NumberFormat>()
export function dollars(amount:number):string {
  if(amount>0 && amount<.000001)return '< '+dollars(.000001)
  const language=locale(),maximumFractionDigits=amount<.01?6:4
  const key=language+maximumFractionDigits
  let currency=currencies.get(key)
  if(!currency){
    currency=new Intl.NumberFormat(language,{style:'currency',currency:'USD',currencyDisplay:'narrowSymbol',
      minimumFractionDigits:2,maximumFractionDigits})
    currencies.set(key,currency)
  }
  return currency.format(amount)
}
export function costLabel(row:Cost) {
  if(!row.priced)return '—'
  const estimate=row.reportedCount<row.priced
  return (estimate?'≈ ':'')+dollars(row.total)+(incomplete(row)?'*':'')
}
