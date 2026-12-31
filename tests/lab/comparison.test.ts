import test from 'node:test'
import assert from 'node:assert/strict'
import {comparisons,gradeTrial,toggleVote,trialReport,type Trial} from '../../src/lab/experiments.ts'

const a:Trial={model:'m1',batch:1,alias:'A',title:'Teste',response:'Café',elapsed:15,first:0}
const b:Trial={...a,model:'m2',alias:'B',response:' café ',elapsed:30,first:undefined}

test('As rubricas preservam UTF-16 e usam os espaços e a caixa do JavaScript',()=>{
  for(const grading of ['exact','flexible','lines'] as const){
    assert.equal(gradeTrial({...a,expected:'\ud800',response:'\ufffd'},grading).match,false)
    assert.equal(gradeTrial({...a,expected:'\ufeffA',response:'A\u0085'},grading).match,false)
  }
  const row={...a,expected:'\ufeffCAFÉ   ΟΣ',response:'cafe\u0301\tος'}
  const graded=gradeTrial(row,'flexible')
  assert.equal(graded.match,true)
  assert.equal(gradeTrial(graded,'flexible'),graded)
})

test('JSON compara chaves próprias, tipos e ordem em arrays inclusive com UTF-16 isolado',()=>{
  const expected='{"__proto__":[1,{"a":null,"b":"\ud800"}],"x":-0}'
  const response='{"x":0,"__proto__":[1.0,{"b":"\\ud800","a":null}]}'
  assert.equal(gradeTrial({...a,expected,response},'json').match,true)
  for(const json of [response.replace('1.0','"1"'),response.replace('\\ud800','�'),
    response.replace('__proto__','constructor'),response.replace('[1.0,','[').replace('}]','},1]')]){
    assert.equal(gradeTrial({...a,expected,response:json},'json').match,false)
  }
})

test('Mais de duas respostas ou empate não concedem voto',()=>{
  const rows=[a,b,{...b,alias:'C'}]
  assert.equal(toggleVote(rows,1,'A',0),rows)
  assert.equal(comparisons(rows,'exact').complete.size,0)
  const tied=comparisons([{...a,vote:true},{...b,vote:true}],'exact')
  assert.deepEqual([...tied.pending],[1])
  assert.equal(tied.voted,0)
})

test('Correção JSON não converte números fora de faixa em null',()=>{
  assert.equal(gradeTrial({...a,response:'[1e999]',expected:'[null]'},'json').match,false)
  assert.equal(gradeTrial({...b,response:'{"x":null}',expected:'{"x":-1e999}'},'json').match,false)
})

test('Gabarito JSON separa números arredondados sem alterar strings, tipos nem ordem de chaves',()=>{
  const matches=(expected:string,response:string)=>gradeTrial({...a,expected,response},'json').match
  const id='9007199254740993'
  assert.equal(matches(id,'9007199254740992'),false)
  assert.equal(matches('[1.0000000000000001]','[1]'),false)
  assert.equal(matches('[1e-800]','[0]'),false)
  assert.equal(matches('-0e9223372036854775808','0'),true)
  assert.equal(matches('1e-9223372036854775809','10e-9223372036854775810'),true)
  assert.equal(matches('1e-9223372036854775809','1e-9223372036854775810'),false)
  assert.equal(matches('{"k":1e999}','{"k":1e999}'),false)
  assert.equal(matches('{"k":'+id+'}','{"k":"'+id+'"}'),false)
  const str=JSON.stringify('id "123" \\ \ud800 '+id)
  assert.equal(matches('{"k":'+id+',"str":'+str+',"n":-0}',
    '{"str":'+str+',"n":0.00,"k":9.007199254740993e15}'),true)
  assert.equal(matches('{"id":'+id+'}','{"id":0'+id+'}'),false)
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
