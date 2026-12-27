import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectWindow,selectTypeScript} from '../../src/chat/selection.ts'
import {rankByScore} from '../../src/platform/native.ts'
import {rank} from '../../native/modules.ts'
import {logic} from '../../src/platform/logic.ts'

test('Janelas longas em Rust validam dimensões e preservam seleções anteriores',()=>{
  const dynamic=logic().large_window
  assert.equal(typeof dynamic,'function')
  const limits={tokens:1,bytes:3,budget:32100,available:32040,byteLimit:140000,full:210000}
  let seed=321
  const rand=(n:number)=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n)
  for(const n of [0,1,30,16383,16384,16385,17002,50000,200000]){
    const costs=new Float64Array(n*3),order=new Uint32Array(n)
    for(let i=0;i<n;i++){
      costs[i*3]=8+rand(130)
      costs[i*3+1]=rand(260)
      costs[i*3+2]=+(rand(5000)===0)
      const k=rand(i+1)
      order[i]=order[k]
      order[k]=i
    }
    for(const priority of [order,undefined]){
      const expected=selectTypeScript(costs,limits,priority)
      const actual=selectWindow(costs,limits,priority)
      assert.deepEqual(actual,expected)
      const params=Float64Array.from(Object.values(limits))
      const selected=dynamic(costs,priority??new Uint32Array(),params)
      assert.deepEqual({tokens:params[0],bytes:params[1],reserve:params[2],selected},expected)
      if(n>0&&priority){
        const first=priority[0]
        priority[0]=n
        assert.throws(()=>selectWindow(costs,limits,priority),RangeError)
        priority[0]=first
      }
      selectWindow(costs,{...limits,available:0},priority)
      assert.deepEqual(actual,expected)
    }
  }
  const p=new Float64Array(6)
  assert.equal(dynamic(new Float64Array(3),new Uint32Array(2),p),undefined)
  assert.equal(dynamic(new Float64Array(4),new Uint32Array(),p),undefined)
  assert.equal(dynamic(new Float64Array(3),new Uint32Array(),p.slice(0,4)),undefined)
})

test('A seleção preserva até o último item quando os vetores excedem o orçamento temporário',()=>{
  const count=300000
  const costs=new Float64Array(count*3)
  for(let i=0;i<count;i++)costs[i*3]=8
  costs[(count-100)*3+2]=1
  const order=Uint32Array.from({length:count},(_,i)=>count-i-1)
  const limits={tokens:0,bytes:0,budget:80,available:80,byteLimit:1000,full:count*8}
  const actual=selectWindow(costs,limits,order)
  assert.deepEqual(actual,selectTypeScript(costs,limits,order))
  assert.equal(actual.selected.length,count)
  for(const index of [0,count-100,count-1])assert.equal(actual.selected[index],1)
})

test('As posições globais cobrem três blocos e mantêm empates e chamadas independentes',()=>{
  const {histogram,positions,capacity}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(rank,'base64'))).exports
  assert.ok(typeof histogram==='function' && typeof positions==='function' && typeof capacity==='function')
  for(const run of [histogram,positions]){
    assert.equal(run(capacity()+1,1),0)
    assert.equal(run(0,2),0)
  }
  assert.equal(positions(1,1),0)
  const n=capacity()*3+1
  const scores=Uint8Array.from({length:n},(_,i)=>i%2===0?255:0)
  const order=rankByScore(scores)
  const ties=rankByScore(scores.fill(0))
  assert.deepEqual(ties,Uint32Array.from({length:n},(_,i)=>n-i-1))
  assert.deepEqual(order,Uint32Array.from({length:n},(_,i)=>i<n/2?n-1-i*2:(n-i)*2-1))
})
