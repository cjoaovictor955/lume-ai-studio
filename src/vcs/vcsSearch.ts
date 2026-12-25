import {documentFile,passages,type Doc} from './extensions.ts'
import {passageRanker} from './relevance.ts'
export {termsFor} from './relevance.ts'

type Hit={name:string,text:string,score:number,relevance:number}
type Progress=(processed:number)=>void

export async function excerpts(file:File,name:string,query:string,signal:AbortSignal) {
  if(file.type!=='application/pdf' && !/\.pdf$/i.test(name))return passages(file,query,signal)
  const results=await (await import('./pdf.ts')).pdfPassages(file,query,signal,false)
  return results.filter((part):part is string=>typeof part==='string')
}

// Process one file at a time, retaining one representative passage per source.
// A weak match in a PDF should never displace a stronger text result.
export async function probeDocuments(suffix:string,docs:Doc[],pending:ReadonlyMap<string,File>,query:string,
  signal:AbortSignal,progress:Progress) {
  const {rank}=passageRanker(query)
  const hits:Hit[]=[]
  let missing=0,images=0,failed=0,matches=0
  for(const [index,doc] of docs.entries()){
    signal.throwIfAborted()
    try {
      const file=pending.get(doc.id)??await documentFile(suffix,doc.id)
      signal.throwIfAborted()
      if(!file){missing++;continue}
      if(file.type.startsWith('image/') || /\.(png|webp|jpe?g)$/i.test(doc.name)){images++;continue}
      let best:Hit|undefined
      for(const text of await excerpts(file,doc.name,query,signal)){
        const relevance=rank(text)
        if(relevance && (!best || relevance>best.relevance))best={name:doc.name,text,score:Math.floor(relevance),relevance}
      }
      if(best){
        matches++
        hits.push(best)
        hits.sort((a,b)=>b.relevance-a.relevance)
        if(hits.length>8)hits.pop()
      }
    }catch{
      signal.throwIfAborted()
      failed++
    }finally{
      if(!signal.aborted)progress(index+1)
    }
  }
  signal.throwIfAborted()
  return {hits,missing,images,failed,matches}
}
