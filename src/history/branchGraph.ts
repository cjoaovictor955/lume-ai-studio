import {branches} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

const load=lazyWasm(branches)

// Never let the mutable Wasm views escape into a tree or a live message index.
function compute(pairs:Uint32Array,operation:'run'|'extend'){
  const wasm=load()
  if(!wasm)return
  const {memory,capacity,INPUT,OUTPUT}=wasm
  const run=wasm[operation]
  if(!(memory instanceof WebAssembly.Memory) || typeof capacity!=='function' || typeof run!=='function' ||
    !(INPUT instanceof WebAssembly.Global) || !(OUTPUT instanceof WebAssembly.Global))
    throw new TypeError('Invalid Lume branches module')
  const count=pairs.length/2
  if(count>capacity())return
  new Uint32Array(memory.buffer,Number(INPUT.value),pairs.length).set(pairs)
  const result=run(count)
  if(operation==='extend' && result===0)return null
  if(result!==1)throw new RangeError('Invalid branch index')
  return new Uint32Array(memory.buffer,Number(OUTPUT.value),pairs.length).slice()
}

export function branchOrder(parents:Uint32Array){
  return compute(parents,'run')
}

// Binary lifting stores one entry per edit per power of two, independent
// of the number of distinct turn positions queried by the transcript.
export function ancestorLayers(first:Uint32Array){
  const count=first.length/2
  const layers=[first]
  let previous=first
  for(let distance=2;;distance*=2){
    let next=compute(previous,'extend')
    if(next===undefined){
      const pairs=new Uint32Array(first.length)
      let any=false
      for(let i=0;i<count;i++){
        const middle=previous[2*i]
        const parent=middle===count?count:previous[2*middle]
        pairs[2*i]=parent
        if(parent<count){
          pairs[2*i+1]=Math.min(previous[2*i+1],previous[2*middle+1])
          any=true
        }
      }
      next=any?pairs:null
    }
    if(!next)return layers
    layers.push(next)
    // A path this long must revisit a node. Keep finite jumps for other
    // components and for messages whose cutoff precedes the cycle.
    if(distance>=count)return layers
    previous=next
  }
}
