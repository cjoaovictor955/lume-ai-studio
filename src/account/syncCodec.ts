import {syncCodec} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'

const load=lazyWasm(syncCodec)

export function base64(bytes:Uint8Array & {toBase64?():string}) {
  if(typeof bytes.toBase64==='function')return bytes.toBase64()
  // SHA-256 digests don't need a Wasm instance or a block buffer.
  if(bytes.length<4096)return btoa(Reflect.apply(String.fromCharCode,null,bytes))
  const wasm=load()
  let result=''
  if(!wasm){
    const block=3*4096
    for(let i=0;i<bytes.length;i+=block)
      result+=btoa(String.fromCharCode(...bytes.subarray(i,i+block)))
    return result
  }
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
     !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume sync codec')
  const size=Number(capacity())
  if(size<=0 || size%3!==0)throw new RangeError('Invalid Base64 block size')
  const input=new Uint8Array(memory.buffer,Number(INPUT.value),size)
  const output=new Uint8Array(memory.buffer,Number(OUTPUT.value),size/3*4)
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
