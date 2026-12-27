import {openWorkspace} from '../history/workspace.ts'
import {historyDelta,type HistoryJob} from './syncHistory.ts'

self.onmessage=async({data}:MessageEvent<HistoryJob>)=>{
  try {
    const db=await openWorkspace(()=>{self.postMessage({unavailable:true})},data.suffix)
    const result=await historyDelta(db,data)
    self.postMessage({result},{transfer:result.packed?[result.packed]:[]})
  } catch(error) {
    self.postMessage({error:error instanceof Error && error.constructor===Error ? error.message : 'Falha ao preparar o histórico.'})
  }
}
