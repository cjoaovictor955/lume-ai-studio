import {context} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

type Limits={
  tokens:number, bytes:number, budget:number, available:number, byteLimit:number, full:number
}
type Selection={selected:Uint8Array,tokens:number,bytes:number,reserve:number}

const load=lazyWasm(context)

// Costs contain (tokens, bytes, pinned) per exchange. An order is supplied
// only in compact mode. Never return a view into the reusable Wasm memory.
export function selectWindow(costs:Float64Array,limits:Limits,order?:Uint32Array):Selection {
  const count=costs.length/3
  if(!Number.isInteger(count) || (order && order.length!==count))
    throw new RangeError('Invalid context metrics')
  const wasm=load()
  if(!wasm)return selectTypeScript(costs,limits,order)
  const {memory,capacity,run,INPUT,OUTPUT,ORDER,PARAMS,TOTALS}=wasm
  if(!(memory instanceof WebAssembly.Memory) || typeof capacity!=='function' || typeof run!=='function' ||
    !(INPUT instanceof WebAssembly.Global) || !(OUTPUT instanceof WebAssembly.Global) ||
    !(ORDER instanceof WebAssembly.Global) || !(PARAMS instanceof WebAssembly.Global) ||
    !(TOTALS instanceof WebAssembly.Global)) throw new TypeError('Invalid Lume context module')
  if(count>capacity())return selectTypeScript(costs,limits,order)
  const {buffer}=memory
  new Float64Array(buffer,Number(INPUT.value),costs.length).set(costs)
  if(order)new Uint32Array(buffer,Number(ORDER.value),count).set(order)
  new Float64Array(buffer,Number(PARAMS.value),6).set([limits.tokens,limits.bytes,limits.budget,
    limits.available,limits.byteLimit,limits.full])
  if(run(count,order?1:0)!==1)throw new RangeError('Invalid context order')
  const [tokens,bytes,reserve]=new Float64Array(buffer,Number(TOTALS.value),3)
  return {tokens,bytes,reserve,selected:new Uint8Array(buffer,Number(OUTPUT.value),count).slice()}
}

// Reference path for browsers with Wasm disabled and oversized histories.
export function selectTypeScript(costs:Float64Array,limits:Limits,order?:Uint32Array):Selection {
  const count=costs.length/3
  const selected=new Uint8Array(count)
  const {budget,available,byteLimit,full}=limits
  let {tokens,bytes}=limits
  let reserve=0,remaining=count
  function take(i:number,required=false){
    if(i>=count)throw new RangeError('Invalid context order')
    if(selected[i])return true
    const cost=costs[i*3],size=costs[i*3+1]
    if(!required && (tokens+cost>available-reserve || bytes+size>byteLimit ||
      (remaining===1 && full>budget)))return false
    selected[i]=1
    remaining--
    tokens+=cost
    bytes+=size
    return true
  }
  for(let i=0;i<count;i++)if(costs[i*3+2])take(i,true)
  const last=count-1
  if(order && count){
    take(last)
    take(0)
    reserve=Math.max(0,Math.min(2100,Math.floor(budget*.1),available-tokens))
    for(let i=last-1;i>=Math.max(0,last-5);i--)take(i)
    for(const i of order)take(i)
  }else{
    for(let i=last;i>=0;i--)if(!take(i))break
  }
  return {selected,tokens:remaining?tokens:full,bytes,reserve}
}
