import test from 'node:test'
import assert from 'node:assert/strict'
import {logic} from '../../src/platform/logic.ts'

test('Code · a prévia e o trecho usam as mesmas linhas UTF-8 normalizadas',()=>{
  const {ProjectIndex,ProjectRange}=logic()
  const index=new ProjectIndex()
  try{
    const input='\uFEFF'+ 'İ🚀\r\n'.repeat(99)+'\rEscolhido\r\nfim'
    const path='src/A"B.ts'
    assert.equal(index.insert_bytes(path,new TextEncoder().encode(input)),'TypeScript')
    assert.deepEqual([...index.search('escolhido')],[0,101])
    assert.deepEqual([...index.layout(0,101)],[102,2,1,100])
    assert.deepEqual(index.preview(0,1),['Escolhido','fim'])
    assert.equal(index.preview(0,0).at(-1),'')
    const [first,last]=index.pick(0,101,99,true)
    assert.equal(index.selection(0,first,last),ProjectRange.Partial)
    assert.equal(index.snippet(0,first,last),'"src/A\\"B.ts" · TypeScript · L99–101\nİ🚀\n\nEscolhido\n')
    assert.equal(index.selection(0,1,102),ProjectRange.Whole)
    assert.equal(index.snippet(0,102,102),'"src/A\\"B.ts" · TypeScript · L102–102\nfim')
  }finally{index.free()}
})

test('Code · falhas de leitura e intervalos inválidos nunca incluem texto',()=>{
  const {ProjectIndex,ProjectRead,ProjectRange}=logic()
  const index=new ProjectIndex()
  try{
    assert.equal(index.plan_read('.env',1),ProjectRead.Skip)
    assert.equal(index.plan_read('a.py',1),ProjectRead.Read)
    assert.equal(index.insert_bytes('a.py',new Uint8Array([255])),undefined)
    assert.equal(index.insert('a.py','a\nb\n'),'Python')
    assert.deepEqual(index.preview(0,0),['a','b'])
    assert.equal(index.snippet(0,1,2),'"a.py" · Python · L1–2\na\nb\n')
    for(const [from,to] of [[0,1],[2,1],[1.1,2],[1,3],[1,2**32+2],[NaN,2],[1,Infinity]]){
      assert.equal(index.selection(0,from,to),ProjectRange.Invalid)
      assert.equal(index.snippet(0,from,to),undefined)
    }
    assert.equal(index.snippet(1,1,1),undefined)
  }finally{index.free()}
})
