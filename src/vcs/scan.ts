import {bestPassages} from './relevance.ts'

export type DocumentJob={file:Blob,query:string,wholeOnly:boolean}
export type DocumentResult={hits:string[]}|{error:string}|{unavailable:true}

// Up to three UTF-8 bytes per UTF-16 unit, plus a BOM and a partial scalar.
const windowBytes=2400*3+6

// Keep the 250-code-unit overlap, including a character split across reads.
// The decoder validates the entire stream even after a perfect top four.
export async function scanDocument({file,query,wholeOnly}:DocumentJob,signal:AbortSignal){
  signal.throwIfAborted()
  const top=bestPassages(query,wholeOnly)
  if(wholeOnly && !top.terms.length)return []
  const reader=file.stream().getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const cancel=()=>{void reader.cancel().catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  let rest=''
  let rankBytes=top.rankBytes
  const tail=new Uint8Array(rankBytes?windowBytes*2:0)
  let pending=0
  let start=performance.now()
  try{
    while(true){
      signal.throwIfAborted()
      const {value,done}=await reader.read()
      signal.throwIfAborted()
      const chunk=decoder.decode(value,{stream:!done})
      if(chunk.includes('\0'))throw Error('Use um arquivo de texto UTF-8.')
      if(!top.complete){
        const source=rest+chunk
        // A few ASCII substring checks are cheaper than projecting the bytes.
        if(rankBytes && top.terms.length<=4 && source.length>2400 && value?.length===chunk.length &&
          !/[^\x00-\x7f]/.test(rest))rankBytes=undefined
        // Join only the prefix needed for a window crossing a stream boundary.
        // Subsequent windows read the original chunk, regardless of its size.
        if(rankBytes && value && pending)tail.set(value.subarray(0,windowBytes),pending)
        let offset=0
        let at=0
        while(source.length-at>2400 || (done && at<source.length)){
          const width=/[\uD800-\uDBFF]/.test(source[at+2399])?2399:2400
          const hit=value && rankBytes?.(offset<pending
            ? tail.subarray(offset,Math.min(offset+windowBytes,pending+value.length))
            : value.subarray(offset-pending,offset-pending+windowBytes))
          if(hit)offset+=hit.advance
          else rankBytes=undefined
          top.offer(source.slice(at,at+width),undefined,hit?.score)
          if(top.complete || source.length-at<=2400){at=source.length;break}
          at+=/[\uDC00-\uDFFF]/.test(source[at+2150])?2149:2150
        }
        rest=source.slice(at)
        if(rankBytes && value && !top.complete){
          if(offset<pending)tail.copyWithin(0,offset,pending+value.length)
          else tail.set(value.subarray(offset-pending))
          pending+=value.length-offset
        }
      }
      if(done || (!top.terms.length && top.complete))break
      // Allow input and cancellation when a host does not support workers.
      if(typeof document!=='undefined' && performance.now()-start>=12){
        await new Promise(resolve=>setTimeout(resolve,0))
        start=performance.now()
      }
    }
    return top.results()
  }finally{
    signal.removeEventListener('abort',cancel)
    await reader.cancel()
  }
}
