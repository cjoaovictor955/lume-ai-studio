import {openWorkspace} from '../history/workspace.ts'
import {prepareLogic,type LogicJob} from '../platform/logic.ts'
import {historyDelta,type HistoryJob} from './syncHistory.ts'

const unavailable=()=>self.postMessage({unavailable:true})
self.onmessageerror=unavailable
self.onmessage=async({data}:MessageEvent<LogicJob<HistoryJob>>)=>{
  try { await prepareLogic(data.logicModule) } catch { return unavailable() }
  try {
    const db=await openWorkspace(unavailable,data.suffix)
    const result=await historyDelta(db,data)
    self.postMessage({result},{transfer:result.packed?[result.packed]:[]})
  } catch(error) {
    self.postMessage({error:error instanceof Error && error.constructor===Error ? error.message : 'Falha ao preparar o histórico.'})
  }
}
