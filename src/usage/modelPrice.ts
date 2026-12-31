import type {Model} from '../../shared/models.ts'
import {rateFor,validRates,type Overrides} from './pricing.ts'
import {locale} from '../ui/i18n.ts'
import {perMinute} from './mediaRates.ts'
import {logic} from '../platform/logic.ts'

type Quote={input:number,output:number}|{amount:number,unit:'/min'|'/1M car.'}

// Cache only supplemental numeric quotes. Recheck custom rates, catalog
// prices and the billing tier on every visit, and format in the active locale.
const quotes=new WeakMap<Model,{id:string,openai:boolean,base:string,minute:number|undefined,quote:Quote|undefined}>()
function supplemental(model:Model):Quote|undefined {
  const {id,provider}=model,openai=provider==='openai'
  const base=openai?(model.apiId??id).replace(/-\d{4}-\d{2}-\d{2}$/,''):id
  const minute=Object.hasOwn(perMinute,base)?perMinute[base]:undefined
  const saved=quotes.get(model)
  if(saved && saved.id===id && saved.openai===openai && saved.base===base && Object.is(saved.minute,minute))return saved.quote
  const quote:Quote|undefined=logic().pricing_quote(id,openai,base,perMinute)
  quotes.set(model,{id,openai,base,minute,quote})
  return quote
}

export function priceFormatter(custom:Overrides,time=Date.now()) {
  const format=new Intl.NumberFormat(locale(),{maximumFractionDigits:8,useGrouping:false})
  const value=(n:number) => '$'+(n>0 && n<1e-8?n.toExponential(2):format.format(n))
  const pair=(input:number,output:number)=>value(input)+'/'+value(output)
  return (model:Model,input=0)=>{
    const {id,provider,catalogPrice}=model
    if(provider==='openrouter' && catalogPrice){
      const local=Object.hasOwn(custom,id)?custom[id]:undefined
      const quote=validRates(local)?local:catalogPrice
      return pair(quote.input,quote.output)
    }
    const rates=rateFor(id,input,custom,time)
    if(rates)return pair(rates.input,rates.output)
    const quote=supplemental(model)
    if(!quote)return '—'
    return 'unit' in quote?value(quote.amount)+quote.unit:pair(quote.input,quote.output)
  }
}
