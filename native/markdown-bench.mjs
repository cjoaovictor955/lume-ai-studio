import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {markdownParts} from '../src/chat/streamActivity.ts'
import {compactFence,sampleMarkdown,sampleReply,streamBlocks} from '../src/chat/streamMarkdown.ts'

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

// Same Rust validation and output, with and without resuming at a sealed section.
const sections=('## Plano 🐈\n\n'+'> Uma nota com **destaque**.\n\n'.repeat(72)).repeat(25)
const snapshots=Array.from({length:96},(_,i)=>sections.slice(0,(i+1)*512))
compare('96 section snapshots, rescan / resume',()=>{
  let last
  return snapshots.map(text=>streamBlocks((last=sampleMarkdown(text,last)).blocks))
},()=>{
  let last
  return snapshots.map(text=>(last=sampleReply(text,last)).display)
})

// Isolate Markdown parsing and server-side markup. No DOM, layout or network.
const code='~~~js\n'+'const a = 1;\n'.repeat(6000)
const render=(text,plugins)=>renderToStaticMarkup(createElement(Markdown,{remarkPlugins:plugins,skipHtml:true},text))
compare('GFM, one open fence of 6000 lines',()=>render(code,[gfm]),()=>{
  const fence=compactFence(code)
  return fence ? render(fence.source,[gfm,fence.restore]) : render(code,[gfm])
})

// Optional trusted checkout. Grow strings like applyEvent, keeping only the
// current sample alive. Check every snapshot once outside the timed runs.
if(process.argv[2]){
  const previous=await import(pathToFileURL(resolve(process.argv[2],'src/chat/streamMarkdown.ts')).href)
  console.log('Streamed split, previous / current, p50/p95 ms per reply including concatenation')
  for(const [name,head,line,count=512,step=256] of [
    ['Short','','Resposta curta. 🌱 ',50,32],
    ['Paragraphs','','Veja **aqui** [o guia](https://example.org/).\n\n'],
    ['Table','Tabela\n\n','| a | b | 🚲 c |\n'],
    ['Quote','> item\n\n','> Uma linha de texto 🌔.\n\n'],
    ['Fence','Exemplo\n\nCódigo\n\n~~~ts\n','let x = 42; // 🚲\n\n'],
    ['No blank lines','','Veja [nome](https://example.org) e [aqui]. 🚲 '],
  ]){
    const body=head+line.repeat(Math.ceil(count*step/line.length))
    const chunks=Array.from({length:count},(_,i)=>body.slice(i*step,(i+1)*step))
    let old,now
    for(const chunk of chunks){
      const text=(now?.text??'')+chunk
      old=previous.sampleMarkdown(text,old)
      now=sampleMarkdown(text,now)
      assert.deepEqual(now.blocks,old.blocks)
    }
    function run(sample){
      let last
      for(const chunk of chunks)last=sample((last?.text??'')+chunk,last)
      return last.blocks
    }
    compare(name+' '+count+'x'+step,()=>run(previous.sampleMarkdown),()=>run(sampleMarkdown))
  }
}
