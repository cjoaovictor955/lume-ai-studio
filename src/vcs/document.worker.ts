import {scanDocument,type DocumentJob,type DocumentResult} from './scan.ts'

// A job owns its worker. Termination immediately stops reads and scoring.
self.onmessage=async({data}:MessageEvent<DocumentJob>)=>{
  try{
    const hits=await scanDocument(data,new AbortController().signal)
    self.postMessage({hits} satisfies DocumentResult)
  }catch(error){
    self.postMessage({error:error instanceof Error?error.message:'Falha ao ler o documento.'} satisfies DocumentResult)
  }
}
