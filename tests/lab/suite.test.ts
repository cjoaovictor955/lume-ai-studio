import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkSuite,quickSuite,readSuite,retryTargets} from '../../src/lab/suite.ts'
import {challenge,requestFor} from '../../src/lab/experiments.ts'
import {makeRound,newDraft} from '../../src/lab/session.ts'
import {forgetStudio,registerStudio,studioModel} from '../../shared/models.ts'

test('Uma janela inválida impede o envio individual e a bateria inteira',()=>{
  const id='@studio:chat-00000000-0000-0000-0000-000000000073'
  const sample={title:'Teste',text:'x'}
  try {
    for(const context of [NaN,Infinity,0]){
      registerStudio(studioModel(id,'Local',context))
      assert.throws(()=>requestFor(id,sample),/janela/)
      assert.throws(()=>checkSuite([sample],['gpt-5.4-mini',id]),/#1 .*janela/)
    }
  } finally {forgetStudio(id)}
})

test('Dificuldades inválidas não podem virar níveis válidos ao atravessar o Wasm',()=>{
  for(const level of [1.5,2**32+1,-(2**32)+1,NaN,Infinity,0,6]){
    assert.throws(()=>challenge('Ordenação',level,()=>assert.fail('sorteio indevido')),RangeError)
    assert.throws(()=>quickSuite(level),RangeError)
    assert.throws(()=>newDraft('Imagem','Código minúsculo',level),RangeError)
  }
})

test('Só instruções de exercícios fornecem texto para desafios sem gerador',()=>{
  for(const name of ['constructor','toString','__proto__','Personalizado']){
    assert.deepEqual(challenge(name,2,()=>0),{text:''})
  }
  assert.match(newDraft('Imagem','Contar formas').taskText,/círculos/)
})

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

test('Retomar valida só o que falta na ordem sorteada e conserva a numeração das próximas tarefas',()=>{
  const id='@studio:chat-00000000-0000-0000-0000-000000000074'
  const models=['gpt-5.4-mini',id]
  const long={title:'Longa',text:'x'.repeat(2000)}
  const short={title:'Curta',text:'ok'}
  const suite=[long,short]
  const retry={...makeRound(2,short.title,short,models,false),taskIndex:1,offset:1}
  try {
    registerStudio(studioModel(id,'Local',8192))
    checkSuite(suite,models)
    registerStudio(studioModel(id,'Local',256))
    assert.throws(()=>checkSuite(suite,models),/#1 .*janela/)
    assert.doesNotThrow(()=>checkSuite(suite,models,retry))
    assert.throws(()=>checkSuite([...suite,long],models,retry),/#3 .*janela/)
    forgetStudio(id)
    assert.throws(()=>checkSuite(suite,models,retry),/#2 /)
    const blind={...retry,order:[id,models[0]],blind:true}
    assert.deepEqual(retryTargets(blind,models,0,1),models)
    assert.deepEqual(retryTargets({...blind,order:models},models,0,1),models)
    assert.deepEqual(retryTargets(blind,models,0,2),[models[0]])
    assert.deepEqual(retryTargets(blind,models,1,2),models)
    assert.deepEqual(retryTargets(retry,models,0,0),[id])
    assert.doesNotThrow(()=>checkSuite(suite,models,blind))
    assert.throws(()=>checkSuite([...suite,short],models,blind),/#3 /)
  } finally {forgetStudio(id)}
})
