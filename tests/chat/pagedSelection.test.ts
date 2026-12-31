import assert from 'node:assert/strict'
import {test} from 'node:test'
import {selectWindow,selectTurnWindow,selectTypeScript,selectedItems} from '../../src/chat/selection.ts'
import {logic} from '../../src/platform/logic.ts'

const limits={tokens:0.125,bytes:3.25,budget:756.5,available:733.25,byteLimit:8000.5,full:5000000}

test('Mudanças de fixados atualizam a coluna e o índice nos limites de paginação',()=>{
  for(const count of [16384,16385]){
    const turns=Array.from({length:count},()=>({pinned:false}))
    const costs=new Float64Array(count*3)
    const order=Uint32Array.from({length:count},(_,i)=>count-i-1)
    for(let i=0;i<count;i++)costs[i*3]=10000
    for(const pinned of [4096,4097,1,0]){
      for(let i=0;i<count;i++)turns[i].pinned=i<pinned
      for(const priority of [undefined,order]){
        const actual=selectTurnWindow(costs,limits,priority,turns)
        assert.equal(actual.selected.reduce((sum,x)=>sum+x,0),pinned)
        assert.deepEqual(actual,selectTypeScript(costs,limits,priority))
      }
    }
    assert.throws(()=>selectTurnWindow(costs,limits,undefined,turns.slice(1)),RangeError)
    order[count-1]=count
    assert.throws(()=>selectTurnWindow(costs,limits,order,turns),/Invalid context order/)
  }
})

test('Uma indicação externa de fixados não pode mudar a seleção nem a ordem das somas',()=>{
  const count=16385,costs=new Float64Array(count*3)
  costs.set([2**53,1,1,1,1,1,1,1,1])
  costs[(count-1)*3]=10000
  const expected=selectTypeScript(costs,limits)
  for(const hints of [[2,1,0],[1,2],[0,1,2,3],[],[0,0,2]]){
    const result=selectWindow(costs,limits,undefined,Uint32Array.from(hints))
    assert.equal(result.tokens,expected.tokens)
    assert.deepEqual(result.selected,expected.selected)
  }
})

test('NaN na coluna de fixados não torna um turno obrigatório em nenhuma janela',()=>{
  for(const count of [16384,16385,300000]){
    const costs=new Float64Array(count*3)
    costs.set([10000,1,NaN])
    const order=Uint32Array.from({length:count},(_,i)=>i)
    for(const priority of [undefined,order]){
      const result=selectWindow(costs,limits,priority)
      assert.equal(result.selected[0],0)
      assert.deepEqual(result,selectTypeScript(costs,limits,priority))
    }
  }
})

test('Seleção paginada inclui fixados nos dois extremos e preserva índices globais e somas fracionárias',()=>{
  const count=300007
  const costs=new Float64Array(count*3+6).subarray(3,-3)
  const order=new Uint32Array(count+2).subarray(1,-1)
  for(let i=0;i<count;i++){
    costs[i*3]=i%7+0.1
    costs[i*3+1]=i%23+0.3
    order[i]=(i*101)%count
  }
  const pins=[1,4095,4096,16384,count-4096,count-2]
  for(const index of pins)costs[index*3+2]=1
  assert.deepEqual(selectWindow(costs,limits,undefined,new Uint32Array(pins)),selectTypeScript(costs,limits))
  assert.throws(()=>selectWindow(costs,limits,undefined,Uint32Array.of(count)),RangeError)
  assert.throws(()=>selectWindow(costs,limits,order,Uint32Array.of(count)),RangeError)
  // Oversized hints must fall back to the canonical pin column before copying.
  const oversized=new Uint32Array(4097).fill(count)
  assert.deepEqual(selectWindow(costs,limits,undefined,oversized),selectTypeScript(costs,limits))
  for(const index of pins)costs[index*3+2]=0
  assert.deepEqual(selectWindow(costs,limits,undefined,new Uint32Array()),selectTypeScript(costs,limits))
  for(const index of pins)costs[index*3+2]=1
  for(const priority of [undefined,order]){
    const result=selectWindow(costs,limits,priority)
    assert.deepEqual(result,selectTypeScript(costs,limits,priority))
    for(const index of pins)assert.equal(result.selected[index],1)
    const snapshot=result.selected.slice()
    selectWindow(costs,{...limits,available:0},priority)
    assert.deepEqual(result.selected,snapshot)
  }
  // An invalid index must still be rejected when no more rows fit.
  order[count-1]=count
  assert.throws(()=>selectWindow(costs,{...limits,available:0},order),{name:'RangeError',message:'Invalid context order'})
})

test('Rolagem entre blocos para no primeiro buraco, sem perder fixados mais antigos',()=>{
  const count=16385
  const costs=new Float64Array(count*3)
  costs[2]=1
  costs[4096*3+1]=9000
  const result=selectWindow(costs,limits)
  assert.equal(result.selected[0],1)
  assert.equal(result.selected[4095],0)
  assert.equal(result.selected[4096],0)
  assert.equal(result.selected[4097],1)
  assert.deepEqual(result,selectTypeScript(costs,limits))
  const turns=Array.from({length:count},(_,i)=>({i}))
  const kept=selectedItems(turns,result.selected)
  assert.equal(kept.length,count-4096)
  assert.equal(kept[0],turns[0])
  assert.equal(kept[1],turns[4097])
})

test('Seletor Rust paginado respeita índices repetidos, ordem inválida e limites de precisão',()=>{
  const select=logic().paged_window
  const count=8193
  const costs=new Float64Array(count*3)
  costs[0]=2**53
  costs[2]=1
  costs[3]=1
  const order=new Uint32Array(count).fill(1)
  order[4096]=4096
  order[count-1]=8192
  const wide={...limits,available:2**54,budget:2**54,full:2**54}
  const params=Float64Array.from(Object.values(wide))
  const selected=select(costs,order,params)
  assert.deepEqual({selected,tokens:params[0],bytes:params[1],reserve:params[2]},selectTypeScript(costs,wide,order))
  assert.throws(()=>select(costs,order.slice(1),params),RangeError)
  assert.throws(()=>select(costs.subarray(1),order,params),RangeError)
  assert.throws(()=>select(costs,order,params.slice(1)),RangeError)
})
