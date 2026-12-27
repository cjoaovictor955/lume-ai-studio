import { lazyWasm } from './wasm.ts'
import { rank, speed } from '../../native/modules.ts'

function bind(exports:WebAssembly.Exports) {
  const { memory, INPUT, OUTPUT, capacity, run, RGBA, painted } = exports
  if (!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
    !(OUTPUT instanceof WebAssembly.Global) || typeof capacity !== 'function' || typeof run !== 'function') {
    throw new TypeError('Invalid Lume WebAssembly module')
  }
  return { histogram:exports.histogram,positions:exports.positions,
    passage:exports.passage, foldLatin:exports.fold_latin,documentKey:exports.document_key,
    documentWindow:exports.document_window,
    foldPunctuated:exports.fold_punctuated,
    termFilter:exports.term_filter,termSlot:exports.term_slot,
    buffer: memory.buffer, input: Number(INPUT.value), output: Number(OUTPUT.value),
    pixels:RGBA instanceof WebAssembly.Global && typeof painted==='function'
      ? {input:Number(RGBA.value),check:(n:number)=>painted(n) as number}:null,
    limit: Number(capacity()), run: (count: number) => run(count) === 1 }
}

function lazyModule(encoded:string){
  const load=lazyWasm(encoded)
  let bound:ReturnType<typeof bind>|undefined
  return ()=>{
    const exports=load()
    if(!exports)return null
    return bound??=bind(exports)
  }
}

const loadSpeed = lazyModule(speed)
const loadRank = lazyModule(rank)

export function hasSelection(data:Uint8ClampedArray) {
  if(data.length%4) throw Error('Pixels RGBA incompletos.')
  const wasm=loadSpeed()
  if(wasm?.pixels) {
    const scratch=new Uint8Array(wasm.buffer,wasm.pixels.input,65536)
    for(let i=0;i<data.length;i+=scratch.length) {
      const slice=data.subarray(i,i+scratch.length)
      scratch.set(slice)
      if(wasm.pixels.check(slice.length)===1) return true
    }
    return false
  }
  for(let i=3;i<data.length;i+=4) if(data[i]<255) return true
  return false
}

export function speedStats(bins: readonly number[]) {
  if (!bins.length) return { median: 0, peak: 0 }
  const wasm = loadSpeed()
  if (wasm && bins.length <= wasm.limit) {
    new Float64Array(wasm.buffer, wasm.input, bins.length).set(bins)
    if (wasm.run(bins.length)) {
      const result = new Float64Array(wasm.buffer, wasm.output, 2)
      return { median: result[0], peak: result[1] }
    }
  }
  const rates = bins.map(chars => chars / 3.5).sort((a, b) => a - b)
  return { median: (rates[Math.floor(rates.length / 2)] + rates[Math.floor((rates.length - 1) / 2)]) / 2,
    peak: rates[rates.length - 1] }
}

export function rankByScore(scores: Uint8Array) {
  const wasm = loadRank()
  if (wasm && scores.length <= wasm.limit) {
    new Uint8Array(wasm.buffer, wasm.input, scores.length).set(scores)
    if (wasm.run(scores.length)) {
      // A later request can reuse the same scratch space.
      return new Uint32Array(wasm.buffer, wasm.output, scores.length).slice()
    }
  }
  if(wasm && scores.length>wasm.limit && scores.length<=0xffff_ffff){
    const {limit,buffer,histogram,positions}=wasm
    if(typeof histogram!=='function'||typeof positions!=='function')throw new TypeError('Invalid Lume ranking module')
    const input=new Uint8Array(buffer,wasm.input,limit)
    const output=new Uint32Array(buffer,wasm.output,limit)
    const order=new Uint32Array(scores.length)
    // Histogram pass first. The second pass maps local rows to their global slots.
    for(const pass of [histogram,positions]){
      for(let start=0;start<scores.length;start+=limit){
        const block=scores.subarray(start,start+limit)
        input.set(block)
        if(pass(block.length,start===0?1:0)!==1)throw new RangeError('Invalid rank block')
        if(pass===positions)for(let i=0;i<block.length;i++)order[output[i]]=start+i
      }
    }
    return order
  }
  const groups: number[][] = []
  for (let i = scores.length - 1; i >= 0; i--) (groups[scores[i]] ??= []).push(i)
  return Uint32Array.from(groups.reverse().flat())
}

const encoder=new TextEncoder()
const decoder=new TextDecoder()

// An exact match must include the last four UTF-8 bytes of the query.
export function termSlot(term:string){
  const wasm=loadRank()
  if(!wasm || typeof wasm.termSlot!=='function')return
  const bytes=encoder.encode(term)
  if(bytes.length<4)return
  return Number(wasm.termSlot(new DataView(bytes.buffer).getUint32(bytes.length-4,true)))
}

export function termFilter(text:string){
  const wasm=loadRank()
  if(!wasm || typeof wasm.termFilter!=='function' || !encoder.encodeInto || text.length>wasm.limit)return
  const input=new Uint8Array(wasm.buffer,wasm.input,wasm.limit)
  const {read,written}=encoder.encodeInto(text,input)
  if(read!==text.length)return
  const words=Number(wasm.termFilter(written))
  if(words)return new Uint32Array(wasm.buffer,wasm.output,words).slice()
}

export function foldLatin(text:string,mode:boolean|'punctuated'=false) {
  const wasm=loadRank()
  const convert=mode==='punctuated'?wasm?.foldPunctuated:mode?wasm?.documentKey:wasm?.foldLatin
  if(!wasm || typeof convert!=='function' || !encoder.encodeInto || text.length>wasm.limit)return
  const input=new Uint8Array(wasm.buffer,wasm.input,wasm.limit)
  const {read,written}=encoder.encodeInto(text,input)
  if(read!==text.length)return
  const size=convert(written)
  if(size>0 || (mode===true && size===0))return decoder.decode(input.subarray(0,size))
}

// Uses the same scratch area as ranking. Never retain a view across calls.
export function passageBonus(dictionary:Uint8Array, text:string, terms:number, projected=false) {
  const wasm=loadRank()
  if(!wasm || typeof wasm.passage!=='function' || !encoder.encodeInto ||
    dictionary.length+text.length>wasm.limit)return
  const input=new Uint8Array(wasm.buffer,wasm.input,dictionary.length+text.length)
  input.set(dictionary)
  const {read,written}=encoder.encodeInto(text,input.subarray(dictionary.length))
  // The UTF-8 length is equal to the UTF-16 length only for ASCII.
  if(read!==text.length || written!==text.length)return
  const result=wasm.passage(dictionary.length,input.length,terms,Number(projected))
  if(result>=0)return result as number
}

// One complete window plus lookahead, at most three bytes per UTF-16 unit.
export function documentWindow(dictionary:Uint8Array,bytes:Uint8Array,terms:number,wholeOnly:boolean){
  const wasm=loadRank()
  if(!wasm || typeof wasm.documentWindow!=='function' || dictionary.length+bytes.length>wasm.limit)return
  const input=new Uint8Array(wasm.buffer,wasm.input,dictionary.length+bytes.length)
  input.set(dictionary)
  input.set(bytes,dictionary.length)
  const score=Number(wasm.documentWindow(dictionary.length,input.length,terms,Number(wholeOnly)))
  if(score>=0)return {score,advance:new Uint32Array(wasm.buffer,wasm.output,1)[0]}
}
