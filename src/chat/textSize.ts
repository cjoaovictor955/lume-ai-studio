import {text as encoded} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

const load=lazyWasm(encoded)
const special=/[\u0000-\u0007\u000b\u000e-\u001f\u0300-\uffff]/
// Copying mostly Latin punctuation or surrogate pairs costs more than a JS scan.
const weightedBmp=/[\u0300-\u1fff\u2070-\ud7ff\ue000-\uffff]/

export function textSize(text:string){
  const first=text.search(special)
  if(first<0 || text.length-first<4096 || !weightedBmp.test(text.slice(first,first+256)))
    return textSizeTypeScript(text,first)
  const wasm=load()
  if(!wasm)return textSizeTypeScript(text,first)
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume text module')
  const input=new Uint16Array(memory.buffer,Number(INPUT.value),capacity())
  const output=new Uint32Array(memory.buffer,Number(OUTPUT.value),2)
  let chars=first,bytes=first*2
  for(let offset=first;offset<text.length;){
    let count=Math.min(text.length-offset,input.length)
    for(let i=0;i<count;i++)input[i]=text.charCodeAt(offset+i)
    // Leave a possible high surrogate for the next block.
    if(offset+count<text.length && (input[count-1]&0xfc00)===0xd800)count--
    if(count<=0 || run(count)!==1)return textSizeTypeScript(text,first)
    chars+=output[0]/4
    bytes+=output[1]
    offset+=count
  }
  return {chars,bytes}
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
