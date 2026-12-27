import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {generations,newAnswer,sessionUsage,sessionUsageTypeScript} from '../src/chat/chat.ts'
import {nativeSessionUsage} from '../src/chat/sessionUsage.ts'
import {usage} from './modules.ts'

function history(size, mixed=false) {
  return Array.from({length:size},(_,i)=>{
    const answer=newAnswer('m')
    answer.usage={type:'usage',input:500+i*31,output:137,reasoning:32,cached:i*30}
    const turn={prompt:{role:'user',text:''},answer}
    if(mixed){
      if(i%3===0)answer.priorUsage=[{type:'usage',input:141,output:37}]
      if(i%7===0){
        turn.edited=true
        turn.generations=[{model:'m',usage:answer.usage},{model:'m',usage:answer.usage,partialUsage:i%2===0}]
      }else if(i%13===0)delete answer.usage
    }
    return turn
  })
}

const paths=[sessionUsageTypeScript,sessionUsage]
function measure(fn,turns,repetitions,expected) {
  let sum=0
  const start=performance.now()
  for(let i=0;i<repetitions;i++)sum+=fn(turns).input
  const micros=(performance.now()-start)*1000/repetitions
  assert.equal(sum,expected*repetitions)
  return micros
}

console.log(process.version,process.platform,process.arch,cpus()[0].model)
const first=history(128)
const cold=paths.map(fn=>{
  const start=performance.now()
  const value=fn(first)
  return {value,micros:(performance.now()-start)*1000}
})
assert.deepEqual(cold[0].value,cold[1].value)
console.log('First call, 128 turns (µs), TypeScript / Wasm',...cold.map(t=>t.micros.toFixed(1)))
const {memory}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(usage,'base64'))).exports
console.log('Wasm memory (bytes)',memory.buffer.byteLength)
console.log('Session totals including copies, p50/p95 (µs), TypeScript / Wasm')
for(const mixed of [false,true]){
  for(const size of [32,128,1024,4096]){
    const turns=history(size,mixed)
    const expected=sessionUsageTypeScript(turns)
    assert.deepEqual(nativeSessionUsage(turns,generations),expected)
    assert.deepEqual(sessionUsage(turns),expected)
    const times=[[],[]]
    for(let round=0;round<45;round++){
      for(const i of [round%2,1-round%2]){
        const micros=measure(paths[i],turns,Math.ceil(16384/size),expected.input)
        if(round>=5)times[i].push(micros)
      }
    }
    console.log(mixed?'mixed':'plain',size,...times.map(values=>{
      values.sort((a,b)=>a-b)
      return values[19].toFixed(2)+'/'+values[37].toFixed(2)
    }))
  }
}
