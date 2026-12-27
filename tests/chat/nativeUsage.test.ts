import assert from 'node:assert/strict'
import {test} from 'node:test'
import {generations,newAnswer,sessionUsage,sessionUsageTypeScript,type Answer,type Turn} from '../../src/chat/chat.ts'
import {nativeSessionUsage} from '../../src/chat/sessionUsage.ts'

type Usage=NonNullable<Answer['usage']>
const zero:Usage={type:'usage',input:0,output:0,reasoning:0,cached:0}
const row:Usage={type:'usage',input:19,output:7,reasoning:3,cached:5}
function turn(usage?:Usage):Turn {
  return {prompt:{role:'user',text:''},answer:{...newAnswer('m'),usage}}
}
const padding=()=>Array.from({length:31},()=>turn(zero))

function check(turns:Turn[]){
  const reference=sessionUsageTypeScript(turns)
  // Exercise the actual native result too, so a silent fallback cannot pass.
  assert.deepEqual(nativeSessionUsage(turns,generations),reference)
  const result=sessionUsage(turns)
  assert.deepEqual(result,reference)
  return result
}

test('Sessões curtas dispensam Wasm e as demais reutilizam o mesmo módulo sem vazar totais',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  for(const turns of [[],[turn(row)],padding()])assert.deepEqual(sessionUsage(turns),sessionUsageTypeScript(turns))
  assert.equal(instances.mock.callCount(),0)
  for(const length of [32,1023,1024,1025,2049]){
    const turns=Array.from({length},()=>turn(row))
    assert.deepEqual(check(turns),{input:length*19,output:length*7,reasoning:length*3,cached:length*5,
      lastInput:19,lastCached:5,partial:false,partialReasoning:false})
  }
  assert.deepEqual(check(Array.from({length:32},()=>turn())),{input:undefined,output:undefined,reasoning:undefined,
    lastInput:undefined,partial:true,partialReasoning:false})
  assert.equal(instances.mock.callCount(),1)
})

test('Uma edição atravessa blocos sem contar o texto substituto ou perder o início do turno',()=>{
  const edited=turn({...row,input:8888})
  edited.edited=true
  edited.generations=[
    {model:'a',usage:row,priorUsage:Array.from({length:2050},()=>row)},
    {model:'b',usage:zero},
  ]
  const turns=[...padding(),edited]
  assert.deepEqual(check(turns),{input:2051*19,output:2051*7,reasoning:2051*3,cached:2051*5,
    lastInput:2051*19,lastCached:2051*5,partial:false,partialReasoning:false})
  edited.generations[0].partialUsage=true
  assert.equal(check(turns).lastCached,undefined)
  assert.equal(check([...turns,turn(zero)]).lastCached,0)
  edited.generations=JSON.parse('[{"model":false}]')
  assert.equal(check(turns).lastInput,8888)
})

test('Descarta registros inválidos sem coerção e distingue zero, subconjuntos incompletos e ausência',()=>{
  const last=turn(zero)
  last.answer.priorUsage=JSON.parse('[null,{"input":"5","output":4},{"input":2,"output":true}]')
  const turns=[...padding(),last]
  assert.deepEqual(check(turns),{input:0,output:0,reasoning:0,cached:0,lastInput:0,partial:true,partialReasoning:false})
  last.answer.priorUsage=JSON.parse('[{"input":4,"output":2,"reasoning":null,"cached":"2"}]')
  assert.deepEqual(check(turns),{input:4,output:2,reasoning:0,cached:0,lastInput:4,partial:false,
    partialCache:true,partialReasoning:true})
  for(const key of ['input','output','reasoning','cached']){
    for(const value of [-1,-0,Number.MIN_VALUE,0.5,NaN,Infinity,-Infinity,20,2**52-.5,2**52,2**52+1,Number.MAX_SAFE_INTEGER+1]){
      last.answer.usage={...row,[key]:value}
      check(turns)
    }
  }
  last.answer.priorUsage=JSON.parse('{}')
  last.answer.usage=undefined
  assert.equal(check(turns).lastInput,undefined)
})

test('Ultrapassar o limite em uma das somas descarta só aquela requisição, mesmo entre blocos',()=>{
  const max=Number.MAX_SAFE_INTEGER
  for(const key of ['input','output'] as const){
    const turns=Array.from({length:1023},()=>turn(zero))
    turns.push(turn({...zero,[key]:max-1}),turn(row),turn({...zero,input:1,output:1}))
    assert.deepEqual(check(turns),{input:1,output:1,[key]:max,reasoning:0,cached:0,lastInput:1,lastCached:0,
      partial:true,partialReasoning:false})
  }
})

test('Sem Wasm o adaptador devolve o controle ao TypeScript e evita tentativas repetidas',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const path='../../src/chat/sessionUsage.ts?blocked'
  const fallback:typeof import('../../src/chat/sessionUsage.ts')=await import(path)
  for(const last of [turn(row),turn()])assert.equal(fallback.nativeSessionUsage([...padding(),last],generations),null)
  assert.equal(blocked.mock.callCount(),1)
})
