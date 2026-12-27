import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withModel, getModel } from '../../shared/models.ts'
import { conversation, newAnswer, forApi } from '../../src/chat/chat.ts'
import { prepare } from '../../src/chat/context.ts'
import { editAnswer, fold, folderPath, fork, lineage, revisionBranch, rewritePrompt, searchMessages, spliceText } from '../../src/history/versions.ts'

function sample() {
  const chat = conversation(withModel(getModel()))
  chat.folder = 'pasta'
  for (let i=0; i<28; i++) {
    chat.turns.push({ prompt: { role:'user',text:'Pergunta ' + i },
      answer: { ...newAnswer(chat.settings.model),text:'Ação ' + i, queries:['consulta ' + i] } })
  }
  return chat
}

test('Edição e reenvio isolam a resposta antiga, o futuro, fixados e buscas posteriores', () => {
  const c = sample()
  c.turns[25].pinned = true
  const original = structuredClone(c)
  const v = fork(c,2,'Edição',2)
  assert.notEqual(v.id,c.id)
  assert.equal(v.folder,c.folder)
  const request = prepare(v.turns,v.settings,{role:'user',text:'novo pedido'})
  assert.deepEqual(request.messages.filter(m => m.role === 'user').map(m => m.text),['Pergunta 0','Pergunta 1'])
  assert.ok(!JSON.stringify(request).includes('Ação 2'))
  assert.ok(!JSON.stringify(request).includes('consulta 2'))
  assert.equal(fork(c,2,'Edição',0).turns.length,0)
  assert.deepEqual(c,original)
})

test('Edição de IA cria outro ramo sem transportar metadados obsoletos', () => {
  const c = sample()
  const v = editAnswer(c,2,'Conteúdo revisado',false)
  assert.equal(v.turns.length,3)
  assert.equal(forApi(v.turns).at(-1)?.text,'Conteúdo revisado')
  assert.deepEqual(v.turns[2].answer.queries,[])
  assert.equal(c.turns[2].answer.text,'Ação 2')
  assert.ok(v.turns[2].edited)
  assert.throws(() => fork(c,-1,'erro'))
})

test('A substituição parcial preserva os dois lados da seleção, inclusive ocorrências repetidas', () => {
  const chat = sample()
  const text = '😊 trecho repetido\n**trecho** fim'
  const i = text.lastIndexOf('trecho')
  assert.equal(spliceText(text,i,i+6,'novo'),'😊 trecho repetido\n**novo** fim')
  assert.throws(() => spliceText(text,i,i,'novo'))
  assert.throws(() => spliceText(text,i,i+6,' '))
  const request = rewritePrompt(chat.turns[3],text,i,i+6,'Simplificar')
  assert.ok(request.text.includes('"trecho":"trecho"'))
  assert.ok(request.text.includes('Pergunta 3') && !request.text.includes('Pergunta 4'))
  assert.ok(!request.text.includes('consulta'))
})

test('Árvore mantém caminhos independentes, mesmo se o ramo intermediário for excluído', () => {
  const c = sample()
  c.temporary = true
  const a = fork(c,4,'A')
  const b = fork(a,3,'B')
  const d = fork(c,5,'D')
  assert.equal(b.temporary,true)
  assert.deepEqual(lineage(b,[c,d,a,sample()]).map(r => r.level),[0,1,2,1])
  assert.deepEqual(lineage(b,[c,d,a]).map(r => r.rails),[[],[true],[true,false],[false]])
  assert.equal(lineage(b,[c,d]).length,3)
  assert.equal(c.turns.length,28)
  assert.equal(a.turns.length,5)
})

test('Busca chega a páginas antigas e distingue o favorito da pergunta do favorito da resposta', () => {
  const c = sample()
  c.turns[0].favoritePrompt = true
  c.turns[1].favoriteAnswer = true
  c.turns[3].answer.text += 'x'.repeat(20000) + ' Tópico raro'
  assert.equal(searchMessages([c],'RARO topico',false,50)[0].index,3)
  assert.equal(searchMessages([c],'acao',false,10).length,10)
  assert.deepEqual(searchMessages([c],'',true,3).map(h => h.side),['answer','prompt'])
  assert.equal(searchMessages([fork(c,4,'A')],'',true,3).length,0)
  assert.ok(!JSON.stringify(forApi(c.turns)).includes('favorite'))
})

test('Caminhos de pastas são independentes dos nomes e toleram referências inválidas', () => {
  const folders = [{ id:'a',name:'Projetos' },{id:'b',parent:'a',name:'Estúdio'},{id:'c',parent:'b',name:'Notas'}]
  assert.deepEqual(folderPath(folders,'c').map(f => fold(f.name)),['projetos','estudio','notas'])
  assert.deepEqual(folderPath(folders,'z'),[])
  assert.equal(folderPath([{id:'a',parent:'a',name:'pasta'}],'a').length,1)
})

test('A edição conserva referências dos turnos e anexos, inclusive texto UTF-16 e nomes de arquivo', () => {
  const c = sample()
  const first = c.turns[0]
  first.prompt.files = [{name:'ação.txt',mime:'text/plain',data:'anexo'}]
  first.prompt.text = ''
  first.favoritePrompt = true
  const revision = revisionBranch(c,1,'Editar','prompt',1)
  assert.equal(revision.turns[0],first)
  assert.equal(fork(c,1,'Ramo').turns[1],c.turns[1])
  assert.equal(searchMessages([c],'',true,5)[0].snippet,'ação.txt')
  const text = '😊abc\ud800'
  const prompt = rewritePrompt(first,text,2,5,'')
  assert.equal(prompt.files,first.prompt.files)
  assert.ok(prompt.text.includes(JSON.stringify({pergunta:'',antes:'😊',trecho:'abc',depois:'\ud800'})))
  assert.equal(spliceText(text,2,5,'🐈'),'😊🐈\ud800')
  assert.throws(()=>revisionBranch(c,1,'Editar','prompt',3),/Ponto de edição inválido/)
  assert.throws(()=>rewritePrompt(first,text,3,2,''),/Selecione o trecho/)
})
