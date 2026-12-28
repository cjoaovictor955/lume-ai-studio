import {test} from 'node:test'
import assert from 'node:assert/strict'
import {topic} from '../../src/chat/topic.ts'
import {conversation, newAnswer, stableTopic, title} from '../../src/chat/chat.ts'
import {withModel,getModel} from '../../shared/models.ts'
import {revisionBranch} from '../../src/history/versions.ts'

test('O assunto remove saudações e pedidos genéricos sem cortar identificadores',()=>{
  for(const [question,subject] of [
    ['Olá! Quero que você me ajude a criar um site de vendas','Site de vendas'],
    ['Tenho uma dúvida. Como organizar os arquivos?','Como organizar os arquivos'],
    ['Faça o seguinte. Corrija o erro do Google Drive.','Correção de erro do Google Drive'],
    ['Por favor, explique main.rs','main.rs'],
    ['Can you write a story about two astronauts?','Story about two astronauts'],
    ['Hola, puedes crear un calendario?','Calendario'],
    ['Como usar C++ e Rust?','Como usar C++ e Rust'],
    ['Crie um índice de documentos para o projeto, mas faça isso com cuidado','Índice de documentos para o projeto']
  ])assert.equal(topic([{prompt:{text:question}}]),subject,question)
})

test('Citações, código, links e uma resposta genérica não determinam o título',()=>{
  const chat=conversation(withModel(getModel()))
  const answer={...newAnswer(chat.settings.model),text:'# Qualquer título da resposta'}
  const first='> Uma citação que não é o assunto\n~~~\ntexto de código\n~~~\nhttps://example.org/a'
  chat.turns.push({prompt:{role:'user',text:first},answer})
  assert.equal(stableTopic(chat).autoTitle,undefined)
  assert.equal(title(chat),'Nova conversa')
  chat.turns.push({prompt:{role:'user',text:'Desenvolva uma agenda de estudos'},answer})
  const stable=stableTopic(chat)
  assert.equal(title(stable),'Agenda de estudos')
  const changed=revisionBranch(stable,1,'Pergunta editada','prompt',0)
  changed.turns.push({prompt:{role:'user',text:'Esta é a última pergunta'},answer})
  assert.equal(title(stableTopic(changed)),'Agenda de estudos')
  assert.equal(title({...changed,name:'Manual'}),'Manual')
})

test('Não lê respostas nem uma sexta pergunta para inventar o assunto',()=>{
  const ignored=Array.from({length:5},()=>({prompt:{text:'Olá'},get answer():never{throw Error('resposta')}}))
  assert.equal(topic([...ignored,{get prompt():never{throw Error('sexta pergunta')}}]),undefined)
})
