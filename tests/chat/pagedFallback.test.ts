import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectTypeScript,selectTurnWindow,selectWindow} from '../../src/chat/selection.ts'

test('A chamada prematura antes de preparar o núcleo no navegador continua visível',()=>{
  const limits={tokens:0,bytes:0,budget:100,available:100,byteLimit:1000,full:1e5}
  const costs=new Float64Array(16385*3)
  costs.set([1,1,1])
  costs[costs.length-3]=101
  selectWindow(new Float64Array(3),limits)
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'process')!
  try {
    // The browser cannot use the synchronous Node loader.
    Object.defineProperty(globalThis,'process',{configurable:true,value:undefined})
    assert.throws(()=>selectWindow(costs,limits),/WebAssembly ainda não está disponível/)
  } finally {
    Object.defineProperty(globalThis,'process',descriptor)
  }
})

test('A rolagem extensa continua se apenas o módulo de contexto conseguiu carregar',t=>{
  const limits={tokens:0,bytes:0,budget:100,available:100,byteLimit:1000,full:1e5}
  selectWindow(new Float64Array(3),limits)
  const costs=new Float64Array(16385*3)
  for(let i=0;i<costs.length;i+=3)costs[i]=10
  const blocked=t.mock.method(WebAssembly,'Module',function(){
    throw new WebAssembly.CompileError('Núcleo indisponível')
  })
  assert.deepEqual(selectWindow(costs,limits),selectTypeScript(costs,limits))
  assert.equal(blocked.mock.callCount(),1)
  const turns=Array.from({length:costs.length/3},(_,i)=>({pinned:i===0}))
  const selected=selectTurnWindow(costs,limits,undefined,turns)
  assert.equal(selected.selected[0],1)
  assert.deepEqual(selected,selectTypeScript(costs,limits))
})
