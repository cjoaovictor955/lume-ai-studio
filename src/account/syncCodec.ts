import {decodeBase64,fromAtob} from '../platform/base64.ts'
import {syncCodec} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

const load=lazyWasm(syncCodec)

function buffers(){
  const wasm=load()
  if(!wasm)return
  const {memory,INPUT,OUTPUT,capacity,run,decode}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' ||
     typeof run!=='function' || typeof decode!=='function')
    throw new TypeError('Invalid Lume sync codec')
  const size=Number(capacity())
  if(size<=0 || size%3!==0)throw new RangeError('Invalid Base64 block size')
  const bytes=new Uint8Array(memory.buffer,Number(INPUT.value),size)
  const encoded=new Uint8Array(memory.buffer,Number(OUTPUT.value),size/3*4)
  return {bytes,encoded,run,decode}
}

export function base64(bytes:Uint8Array & {toBase64?():string}) {
  if(typeof bytes.toBase64==='function')return bytes.toBase64()
  // SHA-256 digests don't need a Wasm instance or a block buffer.
  if(bytes.length<4096)return btoa(Reflect.apply(String.fromCharCode,null,bytes))
  const wasm=buffers()
  let result=''
  if(!wasm){
    const block=3*4096
    for(let i=0;i<bytes.length;i+=block)
      result+=btoa(String.fromCharCode(...bytes.subarray(i,i+block)))
    return result
  }
  const {bytes:input,encoded:output,run}=wasm
  const size=input.length
  const decoder=new TextDecoder()
  try {
    for(let i=0;i<bytes.length;i+=size){
      const block=bytes.subarray(i,i+size)
      input.set(block)
      if(run(block.length)!==1)throw new RangeError('Invalid Base64 block')
      result+=decoder.decode(output.subarray(0,4*Math.ceil(block.length/3)))
    }
    return result
  } finally {
    // The realm caches this instance. Don't retain the last document.
    input.fill(0)
    output.fill(0)
  }
}

const encoder=new TextEncoder()

export function decodeBytes(encoded:string){
  return decodeBase64(encoded,fromWasm)
}

function fromWasm(encoded:string){
  if(encoded.length<4096 || encoded.length%4 || !encoder.encodeInto)return fromAtob(encoded)
  const wasm=buffers()
  if(!wasm)return fromAtob(encoded)
  const {encoded:input,bytes:output,decode}=wasm
  const padding=encoded.endsWith('==')?2:encoded.endsWith('=')?1:0
  const end=encoded.length-padding
  const bytes=new Uint8Array(encoded.length/4*3-padding)
  try {
    for(let i=0;i<end;i+=input.length){
      const block=encoded.slice(i,Math.min(i+input.length,end))
      const {read,written}=encoder.encodeInto(block,input)
      // Preserve atob's whitespace, padding and invalid-character rules.
      if(read!==block.length || written!==read || decode(written)!==1)return fromAtob(encoded)
      bytes.set(output.subarray(0,Math.floor(written*3/4)),i/4*3)
    }
    return bytes
  } finally {
    input.fill(0)
    output.fill(0)
  }
}
