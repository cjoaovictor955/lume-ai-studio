import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { joinDraft, quoteText, readPrompts, useTemplate, writePrompts } from '../../src/chat/drafts.ts'

test('Recuperação conserva a pergunta e o novo rascunho, inclusive em envio só com imagem', () => {
  assert.equal(joinDraft('pergunta','novo\ntexto'), 'pergunta\n\nnovo\ntexto')
  assert.equal(joinDraft('', 'novo'), 'novo')
  assert.equal(joinDraft('pergunta', ''), 'pergunta')
})
test('Citação delimita todas as linhas e posiciona a próxima fora do bloco', () => {
  assert.equal(quoteText(' A\r\n\r\nB '), '> A\n> \n> B\n\n')
})
test('Inserção preserva texto e caracteres de substituição em modelos com ou sem campo', () => {
  assert.equal(useTemplate('Revise {{rascunho}}.', '$& $$ $1'), 'Revise $& $$ $1.')
  assert.equal(useTemplate('Analise','Notas'), 'Notas\n\nAnalise')
  assert.equal(useTemplate('Pergunte',''), 'Pergunte')
})
test('Prompts inválidos e IDs duplicados não autorizam sobrescrever dados', () => {
  for (const invalid of ['{', 'null', '[{}]', '[{"id":"x","text":2,"title":"a"}]']) {
    assert.throws(()=>readPrompts(invalid))
  }
  const item = {id:'123',title:'Exemplo',text:'Um texto'}
  assert.throws(()=>readPrompts(JSON.stringify([item,item])))
  let value:string|null = null
  const storage = {getItem:()=>value, setItem:(_:string,v:string)=>{value=v}}
  writePrompts(storage,'local',[],[item])
  assert.throws(()=>writePrompts(storage,'local',[],[]), /Outra aba/)
  assert.deepEqual(readPrompts(value),[item])
  writePrompts(storage,'local',[item],[])
  assert.deepEqual(readPrompts(value),[])
  value = 'corrompido'
  assert.throws(()=>writePrompts(storage,'local',[],[]))
  assert.equal(value,'corrompido')
})
