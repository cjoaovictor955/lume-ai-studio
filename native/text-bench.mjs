import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {textSizeTypeScript,textSize} from '../src/chat/textSize.ts'

console.log(process.version,process.platform,cpus()[0].model)
const scans=[textSizeTypeScript,textSize]
console.log('UTF-16, 1048576 units, p50/p95 ms including bridge copies, TypeScript / dispatch')
for(const [label,part] of [
  ['Português','Ação e revisão do projeto. '],
  ['Português com travessão','— Ação e revisão do projeto. '],
  ['CJK','東京から北京まで、新しい物語の始まりです。'],
  ['Emoji','🇧🇷 🚀 😀 🏡 '],
  ['Misto','🎨 résumé — português, Ελληνικά, 中文, русский e العربية. ']
]){
  const text=part.repeat(Math.ceil(1048576/part.length)).slice(0,1048576)
  const samples=[[],[]]
  for(let round=0;round<24;round++){
    const outputs=[]
    for(const i of [round%2,1-round%2]){
      const start=performance.now()
      outputs[i]=scans[i](text)
      const duration=performance.now()-start
      if(round>=3)samples[i].push(duration)
    }
    assert.deepEqual(...outputs)
  }
  console.log(label,...samples.map(times=>{
    times.sort((a,b)=>a-b)
    return times[10].toFixed(2)+'/'+times[19].toFixed(2)
  }))
}
