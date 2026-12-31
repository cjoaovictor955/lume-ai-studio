import assert from 'node:assert/strict'
import test from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { exportParts, newAnswer, type Conversation } from '../../src/chat/chat.ts'

function sample(): Conversation {
  return {id:'synthetic',updated:0,temporary:true,settings:withModel(getModel()),turns:[]}
}

test('Markdown preserva partes, espaços e UTF-16 e intercala cada saída com seu código', () => {
  const chat = sample()
  const answer = newAnswer('modelo-local')
  answer.scripts = [
    {type:'code',code:'x',output:'1'},
    {type:'code',code:'y'},
    {type:'code',code:'\ufeff\t',output:'2'},
  ]
  answer.text = ' 🎈\r\n\ud800 '
  chat.turns.push({prompt:{role:'user',text:'\u00a0'},answer})
  assert.deepEqual(exportParts(chat,{prompts:true,scripts:true,outputs:true,replies:true},true),[
    '## Código executado\n\n','x',
    '\n\n','## Saída\n\n','1',
    '\n\n','## Código executado\n\n','y',
    '\n\n','## Saída\n\n','2',
    '\n\n','## modelo-local\n\n',answer.text,
  ])
})

test('Exportar anexos lê somente os nomes e distingue o envio da imagem gerada', () => {
  const chat = sample()
  const file = {name:'imagem.png',mime:'image/png' as const,get data():string { throw Error('Leitura dos bytes') }}
  const answer = newAnswer(chat.settings.model)
  answer.files = [file]
  chat.turns.push({prompt:{role:'user',text:'mensagem',files:[file]},answer})
  assert.deepEqual(exportParts(chat,{attachments:true}),['Anexo: ',file.name,'\n\n','Imagem gerada: ',file.name])
})
