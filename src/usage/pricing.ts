import {mediaCost} from './mediaRates.ts'
import type {Expense} from '../../shared/media.ts'
import {resolveModel} from '../../shared/models.ts'
import {generations,validUsage,type Generation,type Turn} from '../chat/chat.ts'
import {locale} from '../ui/i18n.ts'
import {cost} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import {nativeCost} from './nativeCost.ts'

// USD per million tokens, standard service, 2026-12-23. Sources in guides/recursos.md.
// Keep providers separate, even if the API identifiers match.
export type Rates={input:number,cached:number,output:number,web:number}
type Listed=Rates & {long?:boolean,peak?:boolean}
export type Overrides=Record<string,Rates>
const price=(input:number,cached:number,output:number,web=0,long=false):Listed=>({input,cached,output,web,long})
const standard=new Map<string,Listed>([
  ['gpt-6.2-astra',price(8,.4,40,.01,true)],
  ['gpt-6-astra',price(10,1,50,.01,true)],
  ['gpt-6.1-sol',price(2,.1,10,.01,true)],
  ['gpt-6-sol',price(2,.2,10,.01,true)],
  ['gpt-5.5-pro',price(30,30,180,.01,true)],
  ['gpt-5.4-pro',price(30,30,180,.01,true)],
  ['text-embedding-3-small',price(.02,.02,0)],
  ['text-embedding-3-large',price(.13,.13,0)],
  ['text-embedding-ada-002',price(.10,.10,0)],
  ['gpt-5.4-mini',price(.75,.075,4.5,.01)],
  ['gpt-5.4-nano',price(.2,.02,1.25,.01)],
  ['gpt-5.4',price(2.5,.25,15,.01,true)],
  ['gpt-5.5',price(5,.5,30,.01,true)],
  ['gpt-5.6-sol',price(5,.5,30,.01,true)],
  ['gpt-5.6-terra',price(2,.2,12,.01,true)],
  ['gpt-5.6-luna',price(.2,.02,1.2,.01,true)],
  ['gpt-6.3-astra',price(8,.4,40,.01,true)],
  ['gpt-6.2-sol',price(2,.1,10,.01,true)],
  ['gpt-6.1-terra',price(1,.05,5,.01,true)],
  ['gpt-6-luna',price(.1,.01,.5,.01,true)],
  ['claude-sonnet-5-6',price(2,.1,10,.01)],
  ['claude-opus-5-6',price(4,.2,20,.01)],
  ['gemini-4-neon',price(3,.15,15)],
  ['gemini-helium',price(1.5,.075,7.5)],
  ['openai/gpt-oss-20b',price(.17,.085,.36)],
  ['openai/gpt-oss-120b',price(.33,.165,.71)],
  ['qwen/qwen3.8-27b',price(.8,.8,4)],
  ['@deepseek:deepseek-flash',{...price(.15,.003,.6),peak:true}],
  ['@deepseek:deepseek-v4-pro',{...price(.66,.022,1.98),peak:true}],
  ['@openrouter:openrouter/free',price(0,0,0)]
])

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
  return standard.get(rateId(model))
}
export function validRates(value:unknown):value is Rates {
  return !!value && typeof value==='object' && ['input','cached','output','web'].every(k=>{
    const n=(value as Record<string,unknown>)[k]
    return typeof n==='number' && Number.isFinite(n) && n>=0 && n<=1e6
  })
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
  if(Object.hasOwn(custom,id) && validRates(custom[id]))return {fixed:custom[id]}
  const base=rateId(id)
  if(base!==id && Object.hasOwn(custom,base) && validRates(custom[base]))return {fixed:custom[base]}
  return standard.get(base)
}
function peakHours(time?:number) {
  const date=new Date(time??0),hour=date.getUTCHours()
  return date.getUTCDay()>0 && date.getUTCDay()<6 &&
    ((hour>=1 && hour<4) || (hour>=6 && hour<10))
}
function adjusted(rate:Listed,long:boolean,peak:boolean) {
  const factor=peak || long ? 2 : 1
  return {input:rate.input*factor,cached:rate.cached*factor,output:rate.output*(long?1.5:factor),web:rate.web}
}
export function rateFor(id:string,input:number,custom:Overrides,time?:number) {
  const rate=tariff(id,custom)
  if(!rate)return
  if('fixed' in rate)return rate.fixed
  // Long-context prices apply to all tokens in the individual request.
  return adjusted(rate,!!rate.long && input>longThreshold,!!rate.peak && peakHours(time))
}

function emptyCost(){
  return {audio:0,image:0,input:0,cached:0,output:0,web:0,reported:0,total:0,requests:0,priced:0,
    saved:0,calls:0,missing:0,unknownCache:false,unpricedTools:false,byok:false,unknownRate:false,reportedCount:0}
}
export type Cost=ReturnType<typeof emptyCost>
export function incomplete(row:Cost) {
  return row.missing>0 || row.unknownRate || row.unpricedTools || row.byok
}

const loadCost=lazyWasm(cost)
export function nativeConversationCost(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  if(turns.length+(Array.isArray(expenses)?expenses.length:0)<32)return null
  const wasm=loadCost()
  if(!wasm)return null
  return nativeCost(wasm,turns,expenses,id=>{
    // Only the input length and peak hours vary within a model in this snapshot.
    const rate=tariff(id,custom)
    if(!rate)return ()=>undefined
    if('fixed' in rate)return ()=>rate.fixed
    const long=rate.long && adjusted(rate,true,false)
    const peak=rate.peak && adjusted(rate,false,true)
    return (input:number,time?:number)=>long && input>longThreshold?long:peak && peakHours(time)?peak:rate
  })
}

export function conversationCost(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  return nativeConversationCost(turns,custom,expenses)??conversationCostTypeScript(turns,custom,expenses)
}

export function conversationCostTypeScript(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]) {
  const models=new Map<string,Cost>()
  const total=emptyCost(),last=emptyCost()
  function add(a:Generation,recent:boolean){
    if(!a || typeof a.model!=='string'){total.missing++;return}
    const model=models.get(a.model)??emptyCost()
    models.set(a.model,model)
    const groups=recent?[model,total,last]:[model,total]
    for(const g of groups){
      if(a.partialUsage) g.missing++
      if(a.unpricedTools) g.unpricedTools=true
    }
    for(const item of [...Array.isArray(a.priorUsage)?a.priorUsage:[],a.usage]){
      if(!validUsage(item)){
        for(const g of groups)g.missing++
        continue
      }
      const rates=rateFor(a.model,item.input,custom,a.finishedAt)
      const calls=Number.isSafeInteger(item.webCalls) && item.webCalls!>=0 ? item.webCalls! : 0
      const hit=item.cached
      const valid=hit!==undefined && Number.isSafeInteger(hit) && hit>=0 && hit<=item.input
      const cached=valid?hit:0
      for(const g of groups) {
        g.requests++
        g.calls+=calls
        // OpenRouter reports the charge for this entire request. Do not add
        // token or search fees again. A zero charge is still a reported amount.
        if((a.model?.startsWith('@openrouter:') || a.model?.startsWith('@paint:openrouter:')) && typeof item.costUsd==='number' &&
            Number.isFinite(item.costUsd) && item.costUsd>=0 && item.costUsd<=Number.MAX_SAFE_INTEGER){
          g.reported+=item.costUsd
          g.reportedCount++
          if(item.byok)g.byok=true
        } else if(item.media){
          const value=mediaCost(a.model,item)
          if(value===undefined || !Number.isFinite(value) || value<0){g.unknownRate=true;continue}
          if(item.media.kind==='image')g.image+=value
          else g.audio+=value
          if(item.media.partial)g.missing++
        } else if(rates){
          if(item.input>0 && !valid && rates.input!==rates.cached)g.unknownCache=true
          g.input+=(item.input-cached)*rates.input/1e6
          g.cached+=cached*rates.cached/1e6
          g.saved+=cached*(rates.input-rates.cached)/1e6
          // Reasoning tokens already belong to output.
          g.output+=item.output*rates.output/1e6
          g.web+=calls*rates.web
        } else {
          g.unknownRate=true
          continue
        }
        g.priced++
        g.total=g.audio+g.image+g.input+g.cached+g.output+g.web+g.reported
      }
    }
  }
  for(const [i,turn] of turns.entries()){
    for(const a of generations(turn)){
      if(turn.voiceSession && a.model.startsWith('gpt-live-1.') && !a.usage)continue
      add(a,i===turns.length-1)
    }
    if(Array.isArray(turn.answer.expenses))for(const a of turn.answer.expenses)add(a,i===turns.length-1)
  }
  if(Array.isArray(expenses))for(const a of expenses)add(a,false)
  return {total,last,models}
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
