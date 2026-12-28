import {decodeBase64} from './base64.ts'
// Lazily compile once per realm. Cache a blocked module as unavailable.
export function lazyWasm(encoded:string){
  let instance:WebAssembly.Exports|null|undefined
  return ()=>{
    if(instance!==undefined)return instance
    try {
      instance=instantiate(encoded)
    } catch(error) {
      if(typeof WebAssembly==='undefined' || error instanceof WebAssembly.CompileError ||
        error instanceof WebAssembly.LinkError || error instanceof RangeError)instance=null
      else throw error
    }
    return instance
  }
}

function instantiate(encoded:string){
  // Wasm memory is little-endian. Typed arrays use the host byte order.
  if (typeof WebAssembly === 'undefined' || typeof atob === 'undefined' ||
    new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return null
  const bytes = decodeBase64(encoded)
  return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
}
