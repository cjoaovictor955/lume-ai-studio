import type {bestPassages} from './relevance.ts'

type Batch={items:({str:string}|{type:string})[]}

// PDF.js normally accumulates every item, font and style on a page. Consume
// text in the same order and insert the same single space between PDF items.
export async function scanPage(stream:ReadableStream<Batch>,page:number,top:ReturnType<typeof bestPassages>,signal:AbortSignal){
  signal.throwIfAborted()
  const reader=stream.getReader()
  // A pending read cannot observe throwIfAborted until its stream settles.
  const cancel=()=>{void reader.cancel(signal.reason).catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  let rest='',hasText=false,done=false
  try{
    while(!top.complete){
      signal.throwIfAborted()
      const step=await reader.read()
      signal.throwIfAborted()
      done=step.done
      if(!step.done && !step.value.items.length)continue
      const chunk=step.done?'':step.value.items.map(item=>'str' in item?item.str:'').join(' ')
      const source=hasText?rest+(step.done?'':' '+chunk):chunk.trimStart()
      const length=source.trimEnd().length
      if(length)hasText=true
      let at=0
      // A later item can turn trailing whitespace into interior whitespace.
      while(at+2350<length || (done && at<length)){
        let end=Math.min(at+2350,length)
        if(end<length && /[\uDC00-\uDFFF]/.test(source[end]))end--
        top.offer(source.slice(at,end),page)
        // At EOF the overlap already belongs to this last window.
        if(top.complete || end===length)break
        at+=/[\uDC00-\uDFFF]/.test(source[at+2100])?2099:2100
      }
      if(done)break
      rest=source.slice(at)
    }
    return hasText
  }finally{
    signal.removeEventListener('abort',cancel)
    try{
      if(!done && !signal.aborted)await reader.cancel(new Error('Page scan finished'))
    }finally{reader.releaseLock()}
  }
}
