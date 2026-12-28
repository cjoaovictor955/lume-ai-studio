import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

// Run from the project root. The optional argument is a trusted previous checkout.
async function engine(root) {
  const {startSearch}=await import(pathToFileURL(resolve(root,'src/history/tantivy.ts')).href)
  return startSearch(await WebAssembly.compile(await readFile(resolve(root,'native/search.wasm'))))
}
const engines=await Promise.all([process.argv[2],'.'].filter(Boolean).map(engine))
console.log(process.version,process.platform,cpus()[0].model)
console.log('Warm p50/p95 ms including UTF-8 encoding and result copies, excluding folding, startup and UI',
  engines.length===2?'(baseline / current)':'(current)')

function measure(name,run) {
  const count=21
  const times=engines.map(()=>[])
  for(let r=-3;r<count;r++){
    const results=[]
    for(const i of r%2===0?engines.keys():[...engines.keys()].reverse()){
      const start=performance.now()
      results[i]=run(engines[i])
      if(r>=0)times[i].push(performance.now()-start)
    }
    if(engines.length===2)assert.deepEqual(results[1],results[0],name)
  }
  console.log(name,...times.map(samples=>{
    samples.sort((a,b)=>a-b)
    return samples[Math.floor(count/2)].toFixed(3)+'/'+samples[Math.floor(count*.95)].toFixed(3)
  }))
}

const docs=Array.from({length:20000},(_,i)=>[
  i%2?'relatorio de vendas':'revisao das vendas',
  i%4?'banco regional':'bancos regionais',
  'projeto'+i,i%7?'':'東京',i%11?'':'relatorio relatorio'
].join(' '))
measure('index '+docs.length,e=>e.index(docs))
for(const term of ['ban','banco','vendas','relatorio revisao','banco regi','projeto','banco projeto19991',
  'projeto ausente','東','a'.repeat(250)]){
  measure(term.slice(0,30),e=>e.search(term,docs.length))
}
