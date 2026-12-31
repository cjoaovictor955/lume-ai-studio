import {logic} from '../platform/logic.ts'
import {context} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

type Limits={
  tokens:number, bytes:number, budget:number, available:number, byteLimit:number, full:number
}
type Selection={selected:Uint8Array,tokens:number,bytes:number,reserve:number}

const load=lazyWasm(context)
// Wasm pages remain allocated after a large call. Limit numeric copies to
// 8 MiB, including the chronological mask and any temporary page buffers.
const dynamicBytes=8*1024*1024
export const pinIndexLimit=4096
const fixedCapacity=16384
const noOrder=new Uint32Array()

// One column per 32 filter bits. Only the two columns touched by the
// current term cross the bridge, independent of the total filter width.
export function candidateIndices(columns:Uint32Array,slot:number,head=slot){
  const count=columns.length/64
  if(!Number.isInteger(count) || !Number.isInteger(slot) || slot<0 || slot>=2048 ||
    !Number.isInteger(head) || head<0 || head>=2048)
    throw new RangeError('Invalid context filter')
  const wasm=load()
  if(!wasm)return
  const {capacity,memory,ORDER,candidates}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(ORDER instanceof WebAssembly.Global) ||
    typeof capacity!=='function' || typeof candidates!=='function')throw new TypeError('Invalid Lume context module')
  const scratch=new Uint32Array(memory.buffer,Number(ORDER.value),capacity())
  const block=scratch.length/2
  const result=count>block?new Uint32Array(count):undefined
  const a=count*(slot>>>5),b=count*(head>>>5)
  let total=0
  for(let start=0;start<count;start+=block){
    const size=Math.min(block,count-start)
    scratch.set(columns.subarray(a+start,a+start+size))
    scratch.set(columns.subarray(b+start,b+start+size),size)
    const hits=Number(candidates(size,slot&31,head&31))
    if(hits<0)throw new RangeError('Invalid context filter block')
    if(!result)return scratch.slice(0,hits)
    for(let i=0;i<hits;i++)result[total++]=start+scratch[i]
  }
  return result?.subarray(0,total)??new Uint32Array()
}

// Keep the messages in JS. For long histories only the byte mask crosses
// the bridge, in bounded batches even beyond the dynamic window limit.
export function selectedItems<T>(items:readonly T[],mask:Uint8Array):T[]{
  if(items.length!==mask.length)throw new RangeError('Invalid context mask')
  const wasm=mask.length>=1024 && load()
  if(!wasm)return items.filter((_,i)=>mask[i])
  const {memory,capacity,positions,OUTPUT,ORDER}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(OUTPUT instanceof WebAssembly.Global) ||
    !(ORDER instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof positions!=='function')
    throw new TypeError('Invalid Lume context module')
  const size=Number(capacity())
  const input=new Uint8Array(memory.buffer,Number(OUTPUT.value),size)
  const indices=new Uint32Array(memory.buffer,Number(ORDER.value),size)
  const kept:T[]=[]
  for(let start=0;start<mask.length;start+=size){
    const block=mask.subarray(start,start+size)
    input.set(block)
    const count=Number(positions(block.length))
    if(count<0)throw new RangeError('Invalid context block')
    for(let i=0;i<count;i++)kept.push(items[start+indices[i]])
  }
  return kept
}

// Term masks contain 0 (absent), 1 (literal) or 2 (web only). Resolve
// permissions once per matching turn, never cache them across previews.
export function scoreTerms(count:number,masks:Uint8Array[],allowWeb?:(i:number)=>boolean) {
  if(masks.length>20 || masks.some(mask=>mask.length!==count))
    throw new RangeError('Invalid context masks')
  const scores=new Uint8Array(count)
  if(!masks.length || !count)return scores
  const wasm=load()
  if(!wasm){
    for(let i=0;i<count;i++){
      let web=0
      for(const mask of masks){
        if(mask[i]===1)scores[i]++
        else if(mask[i]===2)web++
        else if(mask[i]!==0)throw new RangeError('Invalid context match')
      }
      if(web && allowWeb?.(i))scores[i]+=web
    }
    return scores
  }
  const {memory,MATCHES,OUTPUT,ORDER,score}=wasm
  if(!(memory instanceof WebAssembly.Memory) || typeof score!=='function' ||
    !(MATCHES instanceof WebAssembly.Global) || !(OUTPUT instanceof WebAssembly.Global) ||
    !(ORDER instanceof WebAssembly.Global))throw new TypeError('Invalid Lume scoring module')
  const block=4096
  const input=new Uint8Array(memory.buffer,Number(MATCHES.value),block*masks.length)
  const output=new Uint8Array(memory.buffer,Number(OUTPUT.value),block)
  const hits=new Uint32Array(memory.buffer,Number(ORDER.value),block)
  for(let start=0;start<count;start+=block){
    const size=Math.min(block,count-start)
    for(let j=0;j<masks.length;j++)input.set(masks[j].subarray(start,start+size),j*size)
    const pending=Number(score(size,masks.length))
    if(pending<0)throw new RangeError('Invalid context match')
    scores.set(output.subarray(0,size),start)
    if(pending && allowWeb){
      // A callback can trigger another plan using the same scratch memory.
      for(const hit of hits.slice(0,pending)){
        const i=start+(hit>>>8)
        if(allowWeb(i))scores[i]+=hit&255
      }
    }
  }
  return scores
}

// Cached message costs outlive changes to pin state. Build both representations
// in one pass and use them synchronously so a stale index can never escape.
export function selectTurnWindow(costs:Float64Array,limits:Limits,order:Uint32Array|undefined,
  turns:readonly {pinned?:boolean}[]):Selection {
  const count=turns.length
  if(costs.length!==count*3 || (order && order.length!==count))
    throw new RangeError('Invalid context metrics')
  let sparse:number[]|undefined
  if(order || count<=fixedCapacity || count>dynamicBytes){
    for(let i=0;i<count;i++)costs[i*3+2]=turns[i].pinned?1:0
  }else{
    sparse=[]
    for(let i=0;i<count;i++){
      const pinned=turns[i].pinned
      costs[i*3+2]=pinned?1:0
      if(pinned && sparse){
        if(sparse.length<pinIndexLimit)sparse.push(i)
        else sparse=undefined
      }
    }
  }
  return selectPrepared(costs,limits,order,sparse)
}

// External hints must match every pin in chronological order, including ties
// in the floating-point sums. Fall back to the canonical column on disagreement.
function checkedPins(costs:Float64Array,pins:Uint32Array,ranked:boolean){
  if(pins.length>pinIndexLimit)return
  const count=costs.length/3
  for(const index of pins)if(index>=count)throw new RangeError('Invalid context order')
  if(ranked)return
  let next=0
  for(let i=0;i<count;i++)if(costs[i*3+2] && pins[next++]!==i)return
  if(next===pins.length)return pins
}

// Costs contain (tokens, bytes, pinned) per exchange. An order is supplied
// only in compact mode. Never return a view into the reusable Wasm memory.
export function selectWindow(costs:Float64Array,limits:Limits,order?:Uint32Array,pins?:Uint32Array):Selection {
  const count=costs.length/3
  if(!Number.isInteger(count) || (order && order.length!==count))
    throw new RangeError('Invalid context metrics')
  const sparse=pins && count>fixedCapacity && count<=dynamicBytes?checkedPins(costs,pins,!!order):undefined
  return selectPrepared(costs,limits,order,sparse)
}

function selectPrepared(costs:Float64Array,limits:Limits,order?:Uint32Array,sparse?:Uint32Array|number[]):Selection {
  const count=costs.length/3
  const wasm=load()
  if(!wasm)return selectTypeScript(costs,limits,order)
  const {memory,capacity,run,INPUT,OUTPUT,ORDER,PARAMS,TOTALS}=wasm
  if(!(memory instanceof WebAssembly.Memory) || typeof capacity!=='function' || typeof run!=='function' ||
    !(INPUT instanceof WebAssembly.Global) || !(OUTPUT instanceof WebAssembly.Global) ||
    !(ORDER instanceof WebAssembly.Global) || !(PARAMS instanceof WebAssembly.Global) ||
    !(TOTALS instanceof WebAssembly.Global)) throw new TypeError('Invalid Lume context module')
  const values=[limits.tokens,limits.bytes,limits.budget,limits.available,limits.byteLimit,limits.full]
  if(count>capacity()){
    if(count>dynamicBytes)return selectTypeScript(costs,limits,order)
    const params=new Float64Array(values)
    const contiguous=order && costs.byteLength+order.byteLength+count+params.byteLength<=dynamicBytes
    // The small scanner may already be loaded when the larger module is
    // blocked. Recover from initialization only, never from selector errors.
    let api:ReturnType<typeof logic>
    try{api=logic()}catch(error){
      if(error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError ||
         error instanceof RangeError)return selectTypeScript(costs,limits,order)
      throw error
    }
    const selected=contiguous?api.large_window(costs,order,params)
      :api.paged_window(costs,order??noOrder,params,sparse)
    if(!selected){
      if(contiguous)throw new RangeError('Invalid context order')
      return selectTypeScript(costs,limits,order)
    }
    return {selected,tokens:params[0],bytes:params[1],reserve:params[2]}
  }
  const {buffer}=memory
  new Float64Array(buffer,Number(INPUT.value),costs.length).set(costs)
  if(order)new Uint32Array(buffer,Number(ORDER.value),count).set(order)
  new Float64Array(buffer,Number(PARAMS.value),6).set(values)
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
