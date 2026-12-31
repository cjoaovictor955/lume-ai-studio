import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { newAnswer, type Turn } from '../../src/chat/chat.ts'
import { prepare, previewContext } from '../../src/chat/context.ts'

const settings=withModel(getModel('gpt-5.6-sol'))
const draft={role:'user' as const,text:'Continuar'}
function turn(question:string,text:string):Turn{
  return {prompt:{role:'user',text:question},answer:{...newAnswer(settings.model),text}}
}

test('Pesquisas deduplicam pela chave original antes de recortar e escapar o texto',()=>{
  const older=turn('A','1'), recent=turn('B','2')
  const url='HTTPS://example.org/único'
  const head='x'.repeat(159)
  const title='y'.repeat(129)
  older.answer.queries=['ignorada',url,head+'🦋',head+'🤗']
  recent.answer.sources=[
    {type:'source',title:'inválida',url:'file:///exemplo'},
    {type:'source',title:title+'🦋',url},
  ]
  const turns=[older,recent]
  const plan=prepare(turns,settings,draft)
  const lines=(message:string)=>message.split('\n').slice(3).map(line=>JSON.parse(line))
  assert.deepEqual(lines(plan.messages[1].text),['Busca: '+head+'\ud83e','Busca: '+head+'\ud83e'])
  assert.deepEqual(lines(plan.messages[3].text),[title+'\ud83e — '+url])
  assert.equal(plan.webNotes,2)
  assert.deepEqual(previewContext(turns,settings,draft),{...plan,messages:[]})
})

test('Recortes JSON preservam unidades UTF-16 nas duas pontas de uma resposta longa',()=>{
  const start='a'.repeat(199),end='z'.repeat(199)
  const question='q'.repeat(159)
  const turns=Array.from({length:16},()=>turn('\ufeff\t '+question+'🦋',start+'🦋'+'X'.repeat(5000)+'🦋'+end))
  const config={...settings,compact:true}
  const plan=prepare(turns,config,draft,9000)
  const rows=plan.prompt.text.split('\n').filter(line=>line.startsWith('{"turno":'))
  assert.ok(rows.length>0)
  for(const line of rows){
    const {pergunta,resposta}=JSON.parse(line)
    assert.equal(pergunta,question+'\ud83e')
    assert.equal(resposta,start+'\ud83e … \udd8b'+end)
  }
  assert.deepEqual(previewContext(turns,config,draft,9000),{...plan,messages:[]})
})

test('Um recorte recusado por falta de espaço pode entrar depois de ampliar a janela',()=>{
  const turns=Array.from({length:45},(_,i)=>turn('q'.repeat(160)+i,'r'.repeat(4400)))
  const config={...settings,compact:true}
  const narrow=previewContext(turns,config,draft,2200)
  const wider=prepare(turns,config,draft,9000)
  const fresh=prepare(turns.slice(),config,draft,9000)
  assert.match(wider.prompt.text,/"turno":37,/)
  assert.doesNotMatch(narrow.prompt.text,/"turno":37,/)
  assert.deepEqual(wider,fresh)
  assert.deepEqual(previewContext(turns,config,draft,2200),narrow)
})

test('URLs repetidas não ocultam consultas ou fontes inéditas de turnos anteriores',()=>{
  const turns=Array.from({length:100},()=>turn('a','b'))
  const item={type:'source' as const,title:'Mesmo link',url:'https://example.org/repetida'}
  for(const row of turns)row.answer.sources=[item]
  turns[0].answer.queries=['Consulta antiga']
  turns[1].answer.sources.push({...item,url:'https://example.org/unica'})
  const plan=prepare(turns,settings,draft)
  assert.equal(plan.webNotes,3)
  assert.match(plan.messages[1].text,/Consulta antiga/)
  assert.match(plan.messages[3].text,/unica/)
  assert.match(plan.messages.at(-1)!.text,/repetida/)
  assert.equal(plan.messages[5].text,'b')
  assert.deepEqual(previewContext(turns,settings,draft),{...plan,messages:[]})
})
