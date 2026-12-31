import {text as encoded} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

const load=lazyWasm(encoded)
const special=/[\u0000-\u0007\u000b\u000e-\u001f\u0300-\uffff]/
// Copying mostly Latin punctuation or surrogate pairs costs more than a JS scan.
const weightedBmp=/[\u0300-\u1fff\u2070-\ud7ff\ue000-\uffff]/

// Dense BMP text has a fixed weight and byte budget. A host regexp can
// confirm this case without copying a multi-megabyte string into Wasm.
const nonWide=/[^\u0800-\u1fff\u2070-\ud7ff\ue000-\uffff]/

function createScanner(){
  const wasm=load()
  if(!wasm)return null
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume text module')
  // The fixed-size, import-free module never grows its memory.
  const input=new Uint16Array(memory.buffer,Number(INPUT.value),capacity())
  const output=new Uint32Array(memory.buffer,Number(OUTPUT.value),4)
  return (text:string,first:number,keyed:boolean)=>{
    let chars=first,bytes=first*2,key=0
    for(let offset=first;offset<text.length;){
      const count=Math.min(text.length-offset,input.length)
      for(let i=0;i<count;i++)input[i]=text.charCodeAt(offset+i)
      if(run(count,offset+count<text.length,keyed,key)!==1 || !output[2])return
      chars+=output[0]/4
      bytes+=output[1]
      offset+=output[2]
      key=output[3]|0
    }
    return {chars,bytes,key}
  }
}

let scanner:ReturnType<typeof createScanner>|undefined
function scan(text:string,first:number,keyed:boolean){
  if(scanner===undefined)scanner=createScanner()
  return scanner?.(text,first,keyed)
}

export function textSize(text:string){
  const first=text.search(special)
  if(first<0)return {chars:text.length,bytes:text.length*2}
  if(first===0 && text.length>=128 && !nonWide.test(text))
    return {chars:text.length*3.5,bytes:text.length*3}
  if(text.length-first>=4096 && weightedBmp.test(text.slice(first,first+256))){
    const size=scan(text,first,false)
    if(size)return {chars:size.chars,bytes:size.bytes}
  }
  return textSizeTypeScript(text,first)
}

export function instructionMetrics(text:string){
  if(text.length>=4096){
    const size=scan(text,0,true)
    if(size)return size
  }
  let key=0
  for(let i=0;i<text.length;i++)key=(Math.imul(key,31)+text.charCodeAt(i))|0
  return {...textSizeTypeScript(text),key}
}

// Approximate text in Latin-equivalent units. Keep the original 3.5 ratio
// for Latin text, but allow ~1 token per CJK character and ~2 per emoji.
// The byte budget is separate and also covers JSON escapes and UTF-8.
export function textSizeTypeScript(text:string,first=text.search(special)) {
  let chars=text.length,bytes=text.length*2
  for(let i=first;i>=0 && i<text.length;i++){
    const code=text.charCodeAt(i)
    if(code<32 && ![8,9,10,12,13].includes(code))bytes+=4
    if(code<0x300)continue
    if(code>=0xd800 && code<=0xdfff){
      const low=text.charCodeAt(i+1)
      if(code<0xdc00 && low>=0xdc00 && low<=0xdfff){i++;chars+=5}
      else {bytes+=4;chars+=2.5}
      continue
    }
    if(code>=0x800)bytes++
    if(code>=0x2000 && code<=0x206f)continue
    chars+=code<0x800 ? .75 : 2.5
  }
  return {chars,bytes}
}
