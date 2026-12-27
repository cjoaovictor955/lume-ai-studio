import assert from 'node:assert/strict'
import test from 'node:test'
import {versionIndex,type Link} from '../../src/history/messageVersions.ts'

test('Dez mil edições no mesmo turno mantêm a ordem e isolam os limites de cada grupo',()=>{
  const rows=Array.from({length:10_000},(_,i)=>({
    id:String(i),link:{parent:i?String(i-1):'origem',at:20,index:20,created:i,side:'answer' as const}
  }))
  const at=versionIndex([{id:'origem'},...rows.reverse(),{id:'outro'},
    {id:'edição',link:{parent:'outro',at:20,index:20,created:0,side:'answer'}}])
  for(let turn=0;turn<40;turn++)if(turn!==20)assert.equal(at('9999',turn),undefined)
  assert.equal(at('origem',20)?.answer?.previous,undefined)
  assert.equal(at('origem',20)?.answer?.next?.id,'0')
  assert.equal(at('5000',20)?.answer?.position,5002)
  assert.equal(at('5000',20)?.answer?.next?.id,'5001')
  assert.deepEqual(at('9999',20),{prompt:undefined,answer:{
    position:10001,count:10001,previous:{id:'9998',index:20,side:'answer'},next:undefined
  }})
  assert.equal(at('outro',20)?.answer?.previous,undefined)
  assert.equal(at('edição',20)?.answer?.next,undefined)
})

test('Uma edição pode ser a origem de outras versões em vários turnos e nos dois lados',()=>{
  const link=(parent:string,at:number,side:Link['side']='answer'):Link=>({parent,at,index:at,side,created:at})
  const at=versionIndex([{id:'base'},{id:'a',link:link('base',1)},
    {id:'b',link:link('a',2,'prompt')},{id:'c',link:link('a',2)},{id:'d',link:link('a',3)}])
  assert.equal(at('a',1)?.answer?.previous?.id,'base')
  assert.equal(at('a',2)?.prompt?.next?.id,'b')
  assert.equal(at('a',2)?.answer?.next?.id,'c')
  assert.equal(at('a',3)?.answer?.next?.id,'d')
  assert.equal(at('a',4),undefined)
})
