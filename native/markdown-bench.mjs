import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {markdownParts} from '../src/chat/streamActivity.ts'
import {compactFence,sampleMarkdown} from '../src/chat/streamMarkdown.ts'

console.log(process.version,process.platform,process.arch,cpus()[0].model)
console.log('p50/p95 ms per run, full TS / sampled dispatch. 4 warmups, 21 measured pairs.')
function compare(label,before,after){
  const runs=[before,after],samples=[[],[]]
  for(let round=0;round<25;round++){
    const outputs=[]
    for(const i of [round%2,1-round%2]){
      const start=performance.now()
      outputs[i]=runs[i]()
      const elapsed=performance.now()-start
      if(round>=4)samples[i].push(elapsed)
    }
    assert.deepEqual(outputs[0],outputs[1])
  }
  console.log(label,...samples.map(times=>{
    times.sort((a,b)=>a-b)
    return times[10].toFixed(3)+'/'+times[19].toFixed(3)
  }))
}

const dense='Linha 🚀 漢字\n\n'.repeat(8000)
compare('Split short lines, UTF-16 '+dense.length,()=>markdownParts(dense),()=>sampleMarkdown(dense).blocks)
const prose='Veja **aqui** [o guia](https://example.org/).\n\n'.repeat(2800)
const stream=Array.from({length:128},(_,i)=>prose.slice(0,(i+1)*1024))
compare('Split 128 growing snapshots of 1024 extra units',()=>stream.map(text=>markdownParts(text)),()=>{
  let sample
  return stream.map(text=>{
    sample=sampleMarkdown(text,sample)
    return sample.blocks
  })
})

// Isolate Markdown parsing and server-side markup. No DOM, layout or network.
const code='~~~js\n'+'const a = 1;\n'.repeat(6000)
const render=(text,plugins)=>renderToStaticMarkup(createElement(Markdown,{remarkPlugins:plugins,skipHtml:true},text))
compare('GFM, one open fence of 6000 lines',()=>render(code,[gfm]),()=>{
  const fence=compactFence(code)
  return fence ? render(fence.source,[gfm,fence.restore]) : render(code,[gfm])
})
