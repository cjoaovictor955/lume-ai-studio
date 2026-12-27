import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {getModel,withModel} from '../shared/models.ts'
import {newAnswer} from '../src/chat/chat.ts'
import * as current from '../src/chat/context.ts'

// node --expose-gc native/chat-bench.mjs [trusted previous checkout]
// Measure the first preview for fresh turn objects. Keep the text payload
// outside the timed section and the heap delta, just as after deserialization.
if(!global.gc)throw Error('Run with node --expose-gc')
const baseline=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/chat/context.ts')).href)
const planners=baseline?[baseline,current]:[current]
const settings=withModel(getModel('gpt-5.6-sol'))
const text='Análise de orçamento, inscrição e confirmação de registros. '
const data=Array.from({length:10000},(_,i)=>({
  prompt:{role:'user',text:'Pergunta '+i+' '+text.repeat(3)},
  answer:{...newAnswer(settings.model),text:'Resposta '+i+' '+text.repeat(14)}
}))
const draft={role:'user',text:'análise de registros'}
const median=values=>values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)].toFixed(2)
function measure(planner,config){
  const turns=data.map(t=>({...t}))
  global.gc()
  const start=process.memoryUsage().heapUsed
  const t=performance.now()
  const result=planner.previewContext(turns,config,draft)
  const ms=performance.now()-t
  global.gc()
  const heap=(process.memoryUsage().heapUsed-start)/1024/1024
  // Keep this chat and its weakly keyed entries alive until after the sample.
  assert.equal(turns.at(-1).answer,data.at(-1).answer)
  return {result,ms,heap}
}
console.log(process.version,process.platform,cpus()[0].model,data.length,'turns, 2 warmups + 11 samples',
  baseline?'(baseline / current)':'(current)')
for(const [mode,config] of Object.entries({normal:settings,rolling:{...settings,rolling:true},compact:{...settings,compact:true}})){
  const reports=planners.map(()=>({ms:[],heap:[]}))
  for(let i=-2;i<11;i++){
    const outputs=[]
    for(const j of i%2?[...planners.keys()].reverse():planners.keys()){
      const {result,ms,heap}=measure(planners[j],config)
      outputs[j]=result
      if(i>=0){reports[j].ms.push(ms); reports[j].heap.push(heap)}
    }
    if(baseline)assert.deepEqual(outputs[0],outputs[1])
  }
  console.log(mode,...reports.map(({ms,heap})=>({
    medianMs:median(ms),minMs:Math.min(...ms).toFixed(2),maxMs:Math.max(...ms).toFixed(2),
    medianHeapDeltaMiB:median(heap)
  })))
}
