import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectWindow,selectTypeScript} from '../../src/chat/selection.ts'
import {context} from '../../native/modules.ts'

test('A seleção Rust coincide com a referência nos dois modos e nas bordas das reservas',t=>{
  let seed=57621
  const next=(max:number)=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%max)
  const loaded=t.mock.method(WebAssembly,'Instance')
  for(let sample=0;sample<1200;sample++){
    const count=sample<3?[1,16384,16385][sample]:1+next(165)
    const costs=new Float64Array(count*3)
    const order=Uint32Array.from({length:count},(_,i)=>i)
    for(let i=0;i<count;i++){
      costs[i*3]=next(400)+8
      costs[i*3+1]=next(1100)
      costs[i*3+2]=Number(next(11)===0)
      const other=next(i+1)
      ;[order[i],order[other]]=[order[other],order[i]]
    }
    const budget=sample%7===0?0:next(35000)
    const limits={tokens:next(4000),bytes:next(5000),budget,available:budget-next(24),
      byteLimit:next(85000),full:sample%2?budget+1:budget}
    for(const priority of [order,undefined]){
      const result=selectWindow(costs,limits,priority)
      assert.deepEqual(result,selectTypeScript(costs,limits,priority))
      if(sample===1)assert.equal(loaded.mock.callCount(),1)
    }
  }
})

test('O módulo rejeita ordens inválidas e a próxima seleção não herda os resultados',()=>{
  const {run,capacity,memory,ORDER,INPUT,OUTPUT,TOTALS}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(context,'base64'))).exports
  assert.ok(typeof run==='function' && typeof capacity==='function' && ORDER instanceof WebAssembly.Global && memory instanceof WebAssembly.Memory)
  assert.ok(INPUT instanceof WebAssembly.Global && OUTPUT instanceof WebAssembly.Global && TOTALS instanceof WebAssembly.Global)
  const metrics=new Float64Array(memory.buffer,Number(INPUT.value),3)
  const chosen=new Uint8Array(memory.buffer,Number(OUTPUT.value),1)
  const totals=new Float64Array(memory.buffer,Number(TOTALS.value),3)
  metrics.set([10,30,1])
  const order=new Uint32Array(memory.buffer,Number(ORDER.value),capacity())
  order[0]=1
  assert.equal(run(1,1),0)
  assert.equal(run(1,2),0)
  order[0]=0
  metrics[2]=0
  assert.equal(run(1,1),1)
  assert.deepEqual([...chosen],[0])
  assert.deepEqual([...totals],[0,0,0])
})

test('Com compilação bloqueada, a janela mantém a ordem e tenta ativar Rust apenas uma vez',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const path='../../src/chat/selection.ts?blocked'
  const fallback:typeof import('../../src/chat/selection.ts')=await import(path)
  const sizes=Float64Array.from({length:900},(_,i)=>[10,50,0][i%3])
  const limits={tokens:2,bytes:12,budget:32,available:32,byteLimit:162,full:3002}
  for(let i=0;i<2;i++){
    const result=fallback.selectWindow(sizes,limits)
    assert.equal(result.tokens,32)
    assert.deepEqual([...result.selected.slice(-4)],[0,1,1,1])
  }
  assert.equal(blocked.mock.callCount(),1)
})
