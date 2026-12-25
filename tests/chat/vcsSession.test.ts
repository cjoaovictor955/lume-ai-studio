import test from 'node:test'
import assert from 'node:assert/strict'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer,chatDefaults} from '../../src/chat/chat.ts'
import {applyAssistant,regularSettings,hasOriginalSettings} from '../../src/chat/vcsSession.ts'
import {editAnswer,fork,revisionBranch} from '../../src/history/versions.ts'
import {fillFields,parseFields,templateLabel} from '../../src/chat/fields.ts'

const original={...withModel(getModel()),system:'  Instrução privada  ',rolling:true,maxTokens:512}
const agent=(name:string)=>({...withModel(getModel()),system:'Sistema '+name,vcs:{id:name,name,locked:true}})

test('Trocar e reaplicar assistentes restaura configurações originais sem poluir o novo chat',()=>{
  const normal=conversation(original)
  const active=applyAssistant(applyAssistant(normal,agent('A')),agent('B'))
  assert.equal(active.id,normal.id)
  assert.equal(active.settings.system,'Sistema B')
  assert.ok(!JSON.stringify(active.settings).includes('privada'))
  assert.equal(chatDefaults(active.settings).system,'')
  const reloaded=JSON.parse(JSON.stringify(active))
  assert.deepEqual(regularSettings(reloaded),original)
  const restored=applyAssistant(active,regularSettings(reloaded)!)
  assert.ok(!('beforeVcs' in restored))
  assert.deepEqual(restored.settings,original)
  assert.ok(!normal.beforeVcs)
})

test('Editar, regenerar e ramificar preservam o caminho de volta ao prompt anterior',()=>{
  const active=applyAssistant(conversation(original),agent('A'))
  active.turns.push({prompt:{role:'user',text:'oi'},answer:newAnswer(active.settings.model)})
  for(const chat of [fork(active,0,'Ramo',1,true),editAnswer(active,0,'Nova',false),revisionBranch(active,0,'Versão','answer',0)]){
    assert.notEqual(chat.id,active.id)
    assert.equal(regularSettings(chat)?.system,original.system)
  }
})

test('Conversas antigas e modelos indisponíveis não herdam outro prompt ou VCS',()=>{
  const chat=conversation(agent('A'))
  assert.equal(hasOriginalSettings(chat),false)
  assert.equal(regularSettings(chat)?.system,'')
  chat.beforeVcs=agent('B')
  assert.equal(hasOriginalSettings(chat),false)
  chat.beforeVcs={...original,model:'inexistente'}
  assert.equal(hasOriginalSettings(chat),false)
})

test('Campos repetidos e rascunho são literais, sem novas substituições',()=>{
  const form=parseFields('Para {{?Pessoa}} em {{?Tom|Formal|Direto|Formal}}. {{?Pessoa}} {{rascunho}}')
  assert.deepEqual(form.fields,[{name:'Pessoa',options:[]},{name:'Tom',options:['Formal','Direto']}])
  assert.equal(fillFields(form,'{{?Pessoa}} $&',['{{rascunho}}','Direto']),'Para {{rascunho}} em Direto. {{rascunho}} {{?Pessoa}} $&')
  assert.equal(templateLabel('Resumo {{?Tema}}','meu texto'),'Resumo ‹Tema›')
  assert.equal(templateLabel('Resumo {{rascunho}}','meu texto'),'Resumo meu texto')
})

test('Preserva exemplos, chaves literais e texto digitado antes da inserção',()=>{
  const text='{{field}} {{?}} {{?Tom|}} {{?X\nY}}'
  assert.deepEqual(parseFields(text).fields,[])
  assert.equal(fillFields(parseFields(text),'início',[]),'início\n\n'+text)
  assert.equal(fillFields(parseFields('{{?__proto__}}'),'texto',['ok']),'texto\n\nok')
})
