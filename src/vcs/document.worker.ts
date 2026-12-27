import {scanDocument,type DocumentJob,type DocumentResult} from './scan.ts'
import {prepareLogic,type LogicJob} from '../platform/logic.ts'

// A job owns its worker. Termination immediately stops reads and scoring.
const unavailable=()=>self.postMessage({unavailable:true} satisfies DocumentResult)
self.onmessageerror=unavailable
self.onmessage=async({data}:MessageEvent<LogicJob<DocumentJob>>)=>{
  try{await prepareLogic(data.logicModule)}catch{return unavailable()}
  try{
    const hits=await scanDocument(data,new AbortController().signal)
    self.postMessage({hits} satisfies DocumentResult)
  }catch(error){
    self.postMessage({error:error instanceof Error?error.message:'Falha ao ler o documento.'} satisfies DocumentResult)
  }
}
