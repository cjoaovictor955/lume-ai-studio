// Keep atob's forgiving whitespace rules and InvalidCharacterError contract.
export function fromAtob(encoded:string){
  const raw=atob(encoded)
  const bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  return bytes
}

export function decodeBase64(encoded:string,fallback=fromAtob){
  const bytes:typeof Uint8Array & {fromBase64?:(value:string)=>Uint8Array<ArrayBuffer>}=Uint8Array
  if(typeof bytes.fromBase64==='function'){
    try {return bytes.fromBase64(encoded)}
    catch(error){
      if(!(error instanceof SyntaxError))throw error
      return fromAtob(encoded)
    }
  }
  return fallback(encoded)
}
