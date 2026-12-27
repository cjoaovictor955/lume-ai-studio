import {scanDocument,type DocumentJob,type DocumentResult} from './scan.ts'
import {postLogicJob} from '../platform/logic.ts'

function offload(job:DocumentJob,signal:AbortSignal){
  return new Promise<string[]|undefined>((resolve,reject)=>{
    let task:Worker
    try{
      task=new Worker(new URL('./document.worker.ts',import.meta.url),{type:'module'})
    }catch{
      resolve(undefined)
      return
    }
    function close(){
      signal.removeEventListener('abort',cancel)
      task.terminate()
    }
    function cancel(){
      close()
      reject(signal.reason)
    }
    function unavailable(){
      close()
      resolve(undefined)
    }
    signal.addEventListener('abort',cancel,{once:true})
    task.onmessage=({data}:MessageEvent<DocumentResult>)=>{
      if('unavailable' in data)return unavailable()
      close()
      if('error' in data)reject(Error(data.error))
      else resolve(data.hits)
    }
    task.onerror=e=>{e.preventDefault();unavailable()}
    task.onmessageerror=unavailable
    try{postLogicJob(task,job)}catch{unavailable()}
  })
}

// One completed search per immutable Blob. Avoid filename, size or timestamp
// keys: distinct accounts and revised documents may share all three.
const latest=new WeakMap<Blob,{query:string,wholeOnly:boolean,hits:string[]}>()

export async function passages(file:Blob,query:string,signal:AbortSignal,wholeOnly=false){
  signal.throwIfAborted()
  const job={file,query:query.slice(0,2000),wholeOnly}
  const prior=latest.get(file)
  if(prior?.query===job.query && prior.wholeOnly===wholeOnly)return prior.hits.slice()
  const parallel=file.size>=1024*1024 && typeof Worker==='function'
  const result=parallel?await offload(job,signal):undefined
  const hits=result??await scanDocument(job,signal)
  signal.throwIfAborted()
  latest.set(file,{query:job.query,wholeOnly,hits:hits.slice()})
  return hits
}
