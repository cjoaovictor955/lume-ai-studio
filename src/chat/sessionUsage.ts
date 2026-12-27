import {usage} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import type {Generation,Turn,generations,sessionUsageTypeScript} from './chat.ts'

const load=lazyWasm(usage)
const fields=5

// Typed arrays would otherwise coerce strings, booleans and null to numbers.
function numeric(value:unknown) {
  return typeof value==='number' ? value : NaN
}

export function nativeSessionUsage(turns:Turn[],edited:typeof generations):ReturnType<typeof sessionUsageTypeScript>|null {
  if(turns.length<32)return null
  const wasm=load()
  if(!wasm)return null
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume usage module')
  const rows=new Float64Array(memory.buffer,Number(INPUT.value),fields*capacity())
  const totals=new Float64Array(memory.buffer,Number(OUTPUT.value),10)
  let offset=0,reset=1

  const write=(answer:Generation,first:boolean)=>{
    const prior=Array.isArray(answer.priorUsage) ? answer.priorUsage : undefined
    const count=prior?.length ?? 0
    // The current request follows all previous ones, even when its usage is missing.
    for(let i=0;i<=count;i++){
      if(offset===rows.length){
        if(run(offset/fields,reset)!==1)return false
        reset=0
        offset=0
      }
      const item=i===count ? answer.usage : prior?.[i]
      rows[offset++]=numeric(item?.input)
      rows[offset++]=numeric(item?.output)
      rows[offset++]=numeric(item?.cached)
      rows[offset++]=numeric(item?.reasoning)
      rows[offset++]=(first && i===0 ? 2 : 0) | (answer.partialUsage ? 1 : 0)
    }
    return true
  }
  for(const turn of turns){
    // Unedited answers already hold the usage fields. Avoid projecting metadata for pricing.
    if(!turn.edited){
      if(!write(turn.answer,true))return null
    }else{
      const answers=edited(turn)
      for(let i=0;i<answers.length;i++)if(!write(answers[i],i===0))return null
    }
  }
  if(run(offset/fields,reset)!==1)return null
  const [input,output,cached,reasoning,lastInput,lastCached,requests,reported,known,partial]=totals
  return {...(lastCached>=0 && {lastCached}),...(reported && {cached}),
    ...(reported>0 && reported<requests && {partialCache:true}),input:requests?input:undefined,output:requests?output:undefined,
    reasoning:known?reasoning:undefined,lastInput:lastInput<0 ? undefined : lastInput,
    partial:!!partial,partialReasoning:known>0 && known<requests}
}
