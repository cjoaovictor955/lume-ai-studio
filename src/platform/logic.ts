import * as bindings from '../../native/generated/logic.js'
import {binary} from '../../native/generated/binary.ts'

function bytes(){
  const api:typeof Uint8Array & {fromBase64?:(s:string)=>Uint8Array<ArrayBuffer>}=Uint8Array
  if(api.fromBase64)return api.fromBase64(binary)
  const data=atob(binary)
  const out=new Uint8Array(data.length)
  for(let i=0;i<data.length;i++)out[i]=data.charCodeAt(i)
  return out
}

let loaded=false
export function logic(){
  if(!loaded){
    bindings.initSync({module:bytes()})
    loaded=true
  }
  return bindings
}
