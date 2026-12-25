import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkSuite,quickSuite,readSuite} from '../../src/lab/suite.ts'
import {requestFor} from '../../src/lab/experiments.ts'

test('Bateria mantém tarefas e gabaritos locais ao salvar e reabrir',()=>{
  const suite=quickSuite(3)
  assert.equal(suite.length,4)
  assert.equal(new Set(suite.map(s=>s.title)).size,4)
  assert.ok(suite.every(s=>s.text && s.expected))
  assert.deepEqual(readSuite(JSON.stringify(suite)),suite)
  const [sample]=readSuite('[{"text":"  Pergunta  ","expected":"gabarito secreto"}]')
  assert.equal(sample.title,'Personalizado')
  const request=requestFor('gpt-5.4-mini',sample)
  assert.equal(request.messages[0].text,'Pergunta')
  assert.ok(!JSON.stringify(request).includes('secreto'))
  assert.equal(request.system,'')
  assert.ok(!request.code && !request.image && !request.web)
})

test('A bateria rejeita documentos inválidos e campos que poderiam alterar a requisição',()=>{
  for(const bad of ['{','null','[]','[{"text":" "}]','[{"text":"s","expected":3}]',
    '[{"text":"ok"},{"text":"a","files":[]}]','[{"text":"x","model":"y"}]',
    '[{"text":"x","system":"outro"}]','[{"text":"x","web":true}]']){
    assert.throws(()=>readSuite(bad),/JSON/)
  }
})

test('Antes do primeiro envio, a verificação alcança a última tarefa e o segundo modelo',()=>{
  const suite=readSuite('[{"text":"teste"},{"text":"final"}]')
  suite[1].text='界'.repeat(140000)
  assert.doesNotThrow(()=>checkSuite(suite,['gpt-5.4-mini']))
  assert.throws(()=>checkSuite(suite,['gpt-5.4-mini','llama-3.1-8b-instant']),/#2/)
})
