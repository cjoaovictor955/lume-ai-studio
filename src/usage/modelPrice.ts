import type {Model} from '../../shared/models.ts'
import {listedRates,validRates,type Overrides} from './pricing.ts'
import {locale} from '../ui/i18n.ts'
import {perMinute} from './mediaRates.ts'

// Base quotes only. Do not infer cache, tool or historical billing from a pair.
// https://developers.openai.com/api/docs/pricing and the corresponding model pages
const openai=new Map<string,[number,number]>([
  ['gpt-6.2-astra',[8,40]],['gpt-6-astra',[10,50]],['gpt-6.1-sol',[2,10]],['gpt-6-sol',[2,10]],
  ['gpt-5.5-pro',[30,180]],['gpt-5.4-pro',[30,180]],['gpt-5.3-codex',[1.75,14]],
  ['gpt-5.2-pro',[21,168]],['gpt-5.2',[1.75,14]],['gpt-5.1',[1.25,10]],['gpt-5',[1.25,10]],
  ['gpt-5-mini',[.25,2]],['gpt-5-nano',[.05,.4]],['gpt-4.1',[2,8]],['gpt-4.1-mini',[.4,1.6]],
  ['gpt-4.1-nano',[.1,.4]],['gpt-4o',[2.5,10]],['gpt-4o-mini',[.15,.6]],
  ['o3',[2,8]],['o3-mini',[1.1,4.4]],['o4-mini',[1.1,4.4]],['omni-moderation-latest',[0,0]],
])

export function priceFormatter(custom:Overrides) {
  const format=new Intl.NumberFormat(locale(),{maximumFractionDigits:8,useGrouping:false})
  const value=(n:number)=>n>0 && n<1e-8?n.toExponential(2):format.format(n)
  const pair=(input:number,output:number)=>value(input)+'/'+value(output)
  return (model:Model)=>{
    const {id,provider,catalogPrice}=model
    if(Object.hasOwn(custom,id) && validRates(custom[id]))return pair(custom[id].input,custom[id].output)
    if(provider==='openrouter' && catalogPrice)return pair(catalogPrice.input,catalogPrice.output)
    const base=provider==='openai'?(model.apiId??id).replace(/-\d{4}-\d{2}-\d{2}$/,''):id
    const rates=listedRates(base)
    if(rates)return pair(rates.input,rates.output)
    if(id==='@openrouter:openai/gpt-oss-20b')return pair(.03,.13)
    if(provider!=='openai')return '—'
    const quote=openai.get(base)
    if(quote)return pair(...quote)
    if(base==='omni-moderation')return '0/0'
    if(Object.hasOwn(perMinute,base))return value(perMinute[base])+'/min'
    if(/^gpt-live-1\.[12]$/.test(base))return value(.05)+'/min'
    if(/^gpt-image-2(?:\.[56]-(?:sunburst|flare))?$/.test(base))return '8/30'
    if(base==='gpt-image-1')return '10/40'
    if(base==='gpt-image-1.5')return '8/32'
    if(/^gpt-(?:realtime|audio)(?:-[\d.]+)?(?:-mini)?$/.test(base))return base.endsWith('-mini')?'10/20':'32/64'
    if(/^tts-1(-hd)?(-1106)?$/.test(base))return (base.includes('-hd')?'30':'15')+'/1M car.'
    return '—'
  }
}
