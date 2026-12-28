import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {scanPage} from '../src/vcs/pdfText.ts'
import {bestPassages} from '../src/vcs/relevance.ts'

// Compare the same synthetic PDF.js text stream, without parsing or rendering.
// Pass the path to a trusted previous checkout with its generated Wasm.
if(!process.argv[2])throw Error('Pass a previous checkout path for comparison.')
const previous=await import(pathToFileURL(resolve(process.argv[2],'src/vcs/relevance.ts')).href)
const implementations=[previous.bestPassages,bestPassages]
const signal=new AbortController().signal
console.log(process.version,process.platform,cpus()[0].model)
console.log('PDF text selection, 400 synthetic pages, p50/p95 ms, previous / current')
for(const [name,text,query] of [
  ['sparse','Relatório de custos — veja página 4. Ação rápida! 🚀 Novo sistema.','seguranca cadastro vendas sistema projeto'],
  ['dense','Projeto de segurança e avaliação do sistema de vendas e cadastro de clientes.','seguranca cadastro vendas sistema projeto'],
  ['partial','Relatório de custos estimados e revisão dos contratos de clientes.','contrato ajuste'],
  ['absent','Ação rápida, contrato urgente — veja página 4.','aguas azuis'],
  ['ascii','Chapter quarterly reports complete estimate for financial audits.','audits corporate years'],
]){
  const items=Array.from({length:48},()=>({str:text}))
  const samples=[[],[]]
  for(let round=0;round<23;round++){
    const results=[]
    for(const i of [round%2,1-round%2]){
      const start=performance.now()
      const top=implementations[i](query,false)
      for(let page=1;page<=400;page++){
        const stream=new ReadableStream({start(controller){
          controller.enqueue({items})
          if(page===400)controller.enqueue({items:[{str:query}]})
          controller.close()
        }})
        await scanPage(stream,page,top,signal)
      }
      results[i]=top.results()
      if(round>=3)samples[i].push(performance.now()-start)
    }
    assert.deepEqual(results[0],results[1])
    assert.match(results[1][0],/^Página 400\n/)
  }
  console.log(name,...samples.map(times=>{
    times.sort((a,b)=>a-b)
    return times[9].toFixed(2)+'/'+times[18].toFixed(2)
  }))
}
