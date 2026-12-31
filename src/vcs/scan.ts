import {bestPassages} from './relevance.ts'
import {bindings} from '../platform/logic.ts'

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
        const split=rest.length,length=split+chunk.length
        // Never flatten a large decoded chunk together with the prefix.
        // Only a window crossing the seam needs a joined string.
        const part=(from:number,to:number)=>from>=split?chunk.slice(from-split,to-split)
          :to<=split?rest.slice(from,to):rest.slice(from)+chunk.slice(0,to-split)
        // A few ASCII substring checks are cheaper than projecting the bytes.
        if(rankBytes && top.terms.length<=4 && length>2400 && value?.length===chunk.length &&
          !/[^\x00-\x7f]/.test(rest))rankBytes=undefined
        // Join only the prefix needed for a window crossing a stream boundary.
        // Subsequent windows read the original chunk, regardless of its size.
        if(rankBytes && value && pending)tail.set(value.subarray(0,windowBytes),pending)
        let offset=0
        // A partial chunk has no complete window yet. The byte cursor
        // advances independently from the decoded UTF-16 positions.
        const at=length<=2400 && !done?0:bindings.document_windows(rest,chunk,done,(start:number,end:number)=>{
          const hit=value && rankBytes?.(offset<pending
            ? tail.subarray(offset,Math.min(offset+windowBytes,pending+value.length))
            : value.subarray(offset-pending,offset-pending+windowBytes))
          if(hit)offset+=hit.advance
          else rankBytes=undefined
          // Byte scoring requires nonempty terms. Neither zero nor a tie
          // at the cutoff can enter the four text results.
          if(!hit || hit.score>top.cutoff)top.offer(part(start,end),undefined,hit?.score)
          return top.complete
        })
        rest=part(at,length)
        if(rankBytes && value && !top.complete){
          if(offset<pending)tail.copyWithin(0,offset,pending+value.length)
          else tail.set(value.subarray(offset-pending))
          pending+=value.length-offset
        }
      }
      // A query without terms may fill the preview immediately. Keep
      // decoding without scoring so malformed tails cannot be cached.
      if(done)break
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
