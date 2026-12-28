import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectWindow,selectTypeScript} from '../../src/chat/selection.ts'
import {context} from '../../native/modules.ts'

test('Filtro em colunas combina as duas pontas do termo e preserva os índices entre blocos',async()=>{
  const {candidates}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(context,'base64'))).exports
  assert.ok(typeof candidates==='function')
  assert.equal(candidates(8193,0,0),-1)
  assert.equal(candidates(1,32,0),-1)
  assert.equal(candidates(1,0,32),-1)
  const path='../../src/chat/selection.ts?filter'
  const {candidateIndices}:typeof import('../../src/chat/selection.ts')=await import(path)
  assert.throws(()=>candidateIndices(new Uint32Array(65),0),RangeError)
  for(const invalid of [-1,0.5,NaN,2048,4294967296]){
    assert.throws(()=>candidateIndices(new Uint32Array(64),invalid),RangeError)
    assert.throws(()=>candidateIndices(new Uint32Array(64),0,invalid),RangeError)
  }
  for(const n of [0,1,8191,8192,8193,24577]){
    const columns=new Uint32Array(n*64)
    for(let i=0;i<n;i++){
      if(i%3===0)columns[i]=1
      if(i%5===0)columns[n*63+i]=0x80000000
    }
    const both=candidateIndices(columns,2047,0)
    const last=candidateIndices(columns,2047)
    const expected=(step:number)=>Uint32Array.from({length:Math.ceil(n/step)},(_,i)=>i*step)
    assert.deepEqual(both,expected(15))
    assert.deepEqual(last,expected(5))
  }
})

test('Materializa somente os turnos escolhidos em ordem e sem perder as bordas entre blocos',async()=>{
  const path='../../src/chat/selection.ts?positions'
  const {selectedItems}:typeof import('../../src/chat/selection.ts')=await import(path)
  const {positions}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(context,'base64'))).exports
  assert.ok(typeof positions==='function')
  assert.equal(positions(16385),-1)
  for(const n of [0,5,1023,1024,16383,16384,16385,50000]){
    const items=Array.from({length:n},(_,i)=>({i}))
    const mask=new Uint8Array(n)
    for(const fill of [1,0,7]){
      for(let i=0;i<n;i++) mask[i]=Number(fill!==0 && (i%fill===0 || i%16384===0 || i===n-1))
      const result=selectedItems(items,mask)
      const expected=items.filter((_,i)=>mask[i])
      assert.equal(result.length,expected.length)
      assert(result.every((item,i)=>item===expected[i]))
    }
  }
})

test('Pontuação em blocos preserva acertos literais e consulta o provedor só para acertos web',async()=>{
  const path='../../src/chat/selection.ts?scoring'
  const {scoreTerms}:typeof import('../../src/chat/selection.ts')=await import(path)
  const {score}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(context,'base64'))).exports
  assert.ok(typeof score==='function')
  assert.equal(score(4097,1),-1)
  assert.equal(score(1,21),-1)
  assert.throws(()=>scoreTerms(2,[Uint8Array.of(1)]),RangeError)
  assert.throws(()=>scoreTerms(1,[Uint8Array.of(3)]),RangeError)
  for(const count of [0,1,4095,4096,4097,16385,65537]){
    for(const terms of [20,1,0]){
      const masks=Array.from({length:terms},(_,j)=>Uint8Array.from({length:count},(_,i)=>
        i%3===0?1:(i+j)%5===0?2:0))
      const expected=Uint8Array.from({length:count},(_,i)=>masks.reduce((n,m)=>
        n+Number(m[i]===1 || (m[i]===2 && i%2===0)),0))
      const checked:number[]=[]
      const scores=scoreTerms(count,masks,i=>{checked.push(i);return i%2===0})
      assert.deepEqual(scores,expected)
      assert.deepEqual(checked,Array.from({length:count},(_,i)=>i).filter(i=>masks.some(m=>m[i]===2)))
      const literal=scoreTerms(count,masks)
      assert.deepEqual(literal,Uint8Array.from({length:count},(_,i)=>masks.reduce((n,m)=>n+Number(m[i]===1),0)))
      assert.deepEqual(scores,expected)
    }
  }
})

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
  assert.equal(fallback.candidateIndices(new Uint32Array(64),7),undefined)
  assert.deepEqual([...fallback.scoreTerms(4,[Uint8Array.of(0,1,2,2),Uint8Array.of(1,1,0,1)],i=>i===2)],[1,2,1,1])
  assert.throws(()=>fallback.scoreTerms(1,[Uint8Array.of(3)]),RangeError)
  const sizes=Float64Array.from({length:900},(_,i)=>[10,50,0][i%3])
  const limits={tokens:2,bytes:12,budget:32,available:32,byteLimit:162,full:3002}
  for(let i=0;i<2;i++){
    const result=fallback.selectWindow(sizes,limits)
    assert.equal(result.tokens,32)
    assert.deepEqual([...result.selected.slice(-4)],[0,1,1,1])
  }
  assert.equal(blocked.mock.callCount(),1)
})
