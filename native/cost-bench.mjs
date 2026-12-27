import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {timed} from '../shared/media.ts'
import {newAnswer} from '../src/chat/chat.ts'
import * as current from '../src/usage/pricing.ts'
import {cost} from './modules.ts'

// Optional argument: root of a trusted checkout of the previous release.
const prior=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/usage/pricing.ts')).href)
const baseline=prior || {conversationCost:current.conversationCostTypeScript}
const paths=[baseline,current]
function history(count,mixed=false){
  const turns=Array.from({length:count},(_,i)=>{
    const model=!mixed?'gpt-5.4':i%17===0?'@deepseek:deepseek-flash':i%5?'gpt-5.4-mini':'gpt-5.4'
    const answer=newAnswer(model)
    answer.usage={type:'usage',input:1000+i*90,output:300+i%50,cached:i*10,webCalls:i%7===1?1:0}
    const turn={prompt:{role:'user',text:''},answer}
    if(mixed){
      answer.finishedAt=1798016400000+i*100000
      if(i%3===0)answer.priorUsage=[{type:'usage',input:1625,output:147}]
      if(i%7===0){
        turn.edited=true
        turn.generations=[{model,usage:answer.usage},{model:'@openrouter:m',usage:{...answer.usage,costUsd:.0012}}]
      }else if(i%13===0)delete answer.usage
      if(i%23===0)answer.expenses=[{model:'gpt-transcribe',usage:timed(27),finishedAt:0}]
    }
    return turn
  })
  const prices=mixed?{'gpt-5.4-mini':{input:.5,cached:.05,output:4,web:.009}}:{}
  return [turns,prices,[]]
}

console.log(process.version,process.platform,process.arch,cpus()[0].model)
const first=history(128)
const cold=paths.map(path=>{
  const start=performance.now()
  const result=path.conversationCost(...first)
  return {result,us:(performance.now()-start)*1000}
})
assert.deepEqual(cold[0].result,cold[1].result)
console.log('First call, 128 turns (µs), baseline / current',...cold.map(t=>t.us.toFixed(1)))
const {memory}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(cost,'base64'))).exports
console.log('Wasm memory (bytes)',memory.buffer.byteLength)
console.log('Costs including copies, p50/p95 (µs),',prior?'previous / current':'reference TS / current')
for(const mode of prior?['plain','mixed','mixed + two labels']:['plain','mixed']){
  for(const size of [32,128,1024,4096]){
    const args=history(size,mode!=='plain')
    const expected=baseline.conversationCost(...args)
    assert.deepEqual(current.nativeConversationCost(...args),expected)
    assert.deepEqual(current.conversationCost(...args),expected)
    const labels=mode==='mixed + two labels'
    const evaluate=path=>{
      const {total,last}=path.conversationCost(...args)
      return labels ? path.costLabel(total)+path.costLabel(last) : total.total
    }
    assert.equal(evaluate(baseline),evaluate(current))
    const reps=Math.ceil(8192/(labels?Math.max(size,128):size))
    const times=[[],[]]
    for(let round=0;round<45;round++){
      const sums=[]
      for(const i of [round%2,1-round%2]){
        let sum=0
        const start=performance.now()
        for(let n=0;n<reps;n++){
          const value=evaluate(paths[i])
          sum+=labels?value.length:value
        }
        const us=(performance.now()-start)*1000/reps
        sums[i]=sum
        if(round>=5)times[i].push(us)
      }
      assert.equal(sums[0],sums[1])
    }
    console.log(mode,size,...times.map(t=>{
      t.sort((a,b)=>a-b)
      return t[19].toFixed(2)+'/'+t[37].toFixed(2)
    }))
  }
}
