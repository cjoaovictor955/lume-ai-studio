import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {prose,streamItems} from '../src/chat/prose.ts'

// Same single active fragment in both cases. No interactive controls,
// browser layout or network. An optional trusted checkout supplies prose().
const before=process.argv[2]?await import(pathToFileURL(resolve(process.argv[2],'src/chat/prose.ts')).href):{prose}
const plugins=[gfm]
function render(frames,parse,resume){
  let previous
  return frames.map(text=>{
    const items=resume?.(text,previous)
    if(items)previous=items
    return renderToStaticMarkup(items?.content??parse(text)??createElement(Markdown,{remarkPlugins:plugins,skipHtml:true},text))
  })
}

console.log(process.version,process.platform,process.arch,cpus()[0].model,process.env.NODE_ENV)
console.log('Streaming markup p50/p95 ms per 10 frames, full / incremental. 16 warmups + 41 measured pairs.')
for(const [name,row,count] of [
  ['Short','Olá, ação!',1],
  ['List','- Verifique **dados** e `cargo test` 🧭.\n',160],
  ['Quotes','> Verifique **dados** e `cargo test` 🧭.\n\n',100],
  ['Mixed','- Exemplo\n- Outro\n\nResumo simples.\n\n',16]
]){
  // Alternate a line in progress and its completion. Keep formatting
  // markers paired for the list control, where the old fast path applies.
  const frames=Array.from({length:10},(_,i)=>row.repeat(count+Math.floor(i/2))+(i%2?row:row.slice(0,7)))
  const run=[()=>render(frames,before.prose),()=>render(frames,prose,streamItems)]
  const samples=[[],[]]
  for(let round=0;round<57;round++){
    const output=[]
    for(const i of [round%2,1-round%2]){
      const start=performance.now()
      output[i]=run[i]()
      const elapsed=performance.now()-start
      if(round>=16)samples[i].push(elapsed)
    }
    assert.deepEqual(output[0],output[1])
  }
  console.log(name,...samples.map(times=>{
    times.sort((a,b)=>a-b)
    return times[20].toFixed(3)+'/'+times[38].toFixed(3)
  }))
}
