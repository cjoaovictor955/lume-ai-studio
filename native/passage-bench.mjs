import {cpus} from 'node:os'
import assert from 'node:assert/strict'
import {passageRanker} from '../src/vcs/relevance.ts'

const body='Projeto de segurança e avaliação do sistema de vendas e cadastro de clientes. '.repeat(15000).slice(0,1048576)
const windows=[]
for(let i=0;i<body.length;i+=2150) windows.push(body.slice(i,i+2400))
console.log(process.version,process.platform,cpus()[0].model,windows.length,'passages')
console.log('Full relevance scan incl. normalization and copies, p50/p95 ms, TypeScript / Rust')
for(const query of ['seguranca vendas cadastro clientes sistema projeto','clientes','projeto seguranca avaliacao sistema vendas cadastro clientes','política de devolução']){
  const scans=[false,true].map(enabled=>passageRanker(query,false,enabled).rank)
  const times=[[],[]]
  for(let round=0;round<24;round++){
    const results=[]
    for(const i of [round%2,1-round%2]){
      const start=performance.now()
      results[i]=windows.map(scans[i])
      const elapsed=performance.now()-start
      if(round>=3) times[i].push(elapsed)
    }
    assert.deepEqual(results[0],results[1])
  }
  console.log(query,...times.map(samples=>{
    samples.sort((a,b)=>a-b)
    return samples[10].toFixed(2)+'/'+samples[19].toFixed(2)
  }))
}
