import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {getModel,withModel} from '../shared/models.ts'
import {newAnswer} from '../src/chat/chat.ts'
import * as current from '../src/chat/context.ts'

// Optional argument: path to a trusted checkout with the previous planner.
const baseline=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/chat/context.ts')).href)
const planners=baseline?[baseline,current]:[current]
const config=withModel(getModel('gpt-5.6-sol'))
console.log(process.version,process.platform,cpus()[0].model)
console.log('Preview p50/p95 ms, warm, including ranking, selection, excerpts and bridge copies',
  baseline?'(baseline / current)':'(current)')
for(const count of [1000,5000]){
  const turns=Array.from({length:count},(_,i)=>({
    pinned:i===150,
    prompt:{role:'user',text:'Pergunta '+i+' '+'O documento e o projeto de infraestrutura. '.repeat(8)},
    answer:{...newAnswer(config.model),text:'Resposta '+i+' '+'Análise de registros e conclusões técnicas. '.repeat(35)}
  }))
  for(const mode of ['compact','rolling','repeated','new query']){
    const settings={...config,compact:mode!=='rolling',rolling:mode==='rolling'}
    const times=planners.map(()=>[])
    for(let r=0;r<26;r++){
      const suffix=mode==='new query'?r:0
      const terms=Array.from({length:19},(_,i)=>'keyword'+i+'a'+suffix)
      const prompt={role:'user',text:terms.join(' ')+' consulta'+(mode==='repeated'?0:r)}
      const results=[]
      for(const i of r%2===0?planners.keys():[...planners.keys()].reverse()){
        const start=performance.now()
        results[i]=planners[i].previewContext(turns,settings,prompt,31000)
        const elapsed=performance.now()-start
        if(r>=5)times[i].push(elapsed)
      }
      if(baseline)assert.deepEqual(results[0],results[1])
    }
    console.log(count,mode,...times.map(samples=>{
      samples.sort((a,b)=>a-b)
      return samples[10].toFixed(3)+'/'+samples[19].toFixed(3)
    }))
  }
}
