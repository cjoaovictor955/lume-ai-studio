import test from 'node:test'
import assert from 'node:assert/strict'
import {comparisons,gradeTrial,toggleVote,trialReport,type Trial} from '../../src/lab/experiments.ts'

const a:Trial={model:'m1',batch:1,alias:'A',title:'Teste',response:'Café',elapsed:15,first:0}
const b:Trial={...a,model:'m2',alias:'B',response:' café ',elapsed:30,first:undefined}

test('Correção JSON não converte números fora de faixa em null',()=>{
  assert.equal(gradeTrial({...a,response:'[1e999]',expected:'[null]'},'json').match,false)
  assert.equal(gradeTrial({...b,response:'{"x":null}',expected:'{"x":-1e999}'},'json').match,false)
})

test('Só rodadas completas entram no comparativo, mesmo sem gabarito',()=>{
  const rows=[{...a,batch:3,first:10},{...b,batch:2,alias:undefined,response:'B'},
    {...a,batch:2,alias:undefined,response:'A'},b,a]
  const exact=comparisons(rows,'exact')
  assert.deepEqual([...exact.complete],[2,1])
  assert.deepEqual([...exact.blind],[1])
  assert.deepEqual([...exact.different],[2,1])
  assert.deepEqual([...comparisons(rows,'flexible').different],[2])
  assert.deepEqual(exact.models.get('m1'),{starts:3,firstMs:10,votes:0,decisions:0})
  assert.equal(exact.models.get('m2')?.starts,0)
  assert.equal(comparisons([a,b],'json').different.size,1)
})

test('Votos ficam vinculados à rodada, mesmo quando as letras mudam',()=>{
  const rows=[a,b,{...a,batch:2,alias:'B'},{...b,batch:2,alias:'A'}]
  const first=toggleVote(rows,1,'A',0)
  const both=toggleVote(first,2,'B',1)
  assert.equal(toggleVote(both,1,'B',1),both)
  assert.deepEqual(both.map(r=>r.vote),[true,false,true,false])
  const stats=comparisons(both,'exact')
  assert.equal(stats.voted,2)
  assert.equal(stats.models.get('m1')?.votes,2)
  assert.equal(stats.models.get('m2')?.decisions,2)
  const changed=toggleVote(both,2,'A',1)
  assert.deepEqual(changed.map(r=>r.vote),[true,false,false,true])
  assert.equal(comparisons(toggleVote(changed,2,'A',1),'exact').voted,1)
  assert.equal(toggleVote([a],1,'A',0)[0].vote,undefined)
  assert.doesNotMatch(JSON.stringify(trialReport(both,{},false)),/m1|m2/)
})
