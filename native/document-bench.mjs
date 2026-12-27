import {cpus} from 'node:os'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {passages} from '../src/vcs/documentSearch.ts'

// Use a different immutable Blob on every pass, including warmup.
// A trusted previous checkout is optional for end-to-end comparison.
const previous=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/vcs/extensions.ts')).href)
const scans=previous?[previous.passages,passages]:[passages]
const signal=new AbortController().signal
console.log(process.version,process.platform,cpus()[0].model)
console.log('16 MiB UTF-8, complete read including decoding + ranking, new Blob per run, p50/p95 ms')
for(const [name,phrase,query] of [
  ['mixed','Relatório de custos — veja página 4. Ação rápida! 🚀 Novo sistema. ','seguranca cadastro vendas sistema projeto'],
  ['accented','Projeto de segurança e avaliação do sistema de vendas e cadastro de clientes. ','seguranca cadastro vendas sistema projeto'],
  ['late match','Relatório de custos — veja página 4. Ação rápida! 🚀 Novo sistema. ','aguas azuis'],
  ['all perfect','Projeto de segurança e avaliação do sistema de vendas e cadastro de clientes. ','cadastro clientes'],
]){
  const content=new Blob([phrase.repeat(Math.ceil(16*1024*1024/Buffer.byteLength(phrase))),'Último registro de águas azuis'])
  const times=scans.map(()=>[])
  for(let round=0;round<23;round++){
    const result=[]
    for(const i of round%2?[...scans.keys()].reverse():scans.keys()){
      const file=content.slice()
      const start=performance.now()
      result[i]=await scans[i](file,query,signal)
      const duration=performance.now()-start
      if(round>=3)times[i].push(duration)
    }
    if(previous)assert.deepEqual(result[0],result[1])
    if(name==='late match')assert(result[0][0]?.endsWith('águas azuis'))
  }
  console.log(name,...times.map(values=>{
    values.sort((a,b)=>a-b)
    return values[9].toFixed(2)+'/'+values[18].toFixed(2)
  }))
}
