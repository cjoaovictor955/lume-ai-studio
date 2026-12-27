import {bestPassages} from './relevance.ts'

export type DocumentJob={file:Blob,query:string,wholeOnly:boolean}
export type DocumentResult={hits:string[]}|{error:string}|{unavailable:true}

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
        let at=0
        while(source.length-at>2400 || (done && at<source.length)){
          const width=/[\uD800-\uDBFF]/.test(source[at+2399])?2399:2400
          top.offer(source.slice(at,at+width))
          if(top.complete || source.length-at<=2400){at=source.length;break}
          at+=/[\uDC00-\uDFFF]/.test(source[at+2150])?2149:2150
        }
        rest=source.slice(at)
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
